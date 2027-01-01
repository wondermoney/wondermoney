#!/usr/bin/env node
// Verifies what this branch changes, and only that, before it is pushed: the agent loop of
// .claude/skills/verify-changed/SKILL.md. CI runs the full suites.
//
//   pnpm verify:changed              # tiers 1-3 for the packages the branch touches
//   pnpm verify:changed --dry-run    # print the plan and run nothing
//   pnpm verify:changed --full       # also the touched packages' full test suites
//   pnpm verify:changed --base <ref> # compare with <ref> instead of origin/develop
//
// The change is everything between the merge base with the base ref and the working tree:
// commits, staged and unstaged edits, and untracked files. A package is touched when a changed
// path other than Markdown is under its directory. A package is affected when pnpm-lock.yaml
// changed and something it depends on resolves differently (scripts/lockfile-changes.mjs).
//   Tier 1: build:lib when a library package changed, then the tests related to the changed
//           files (vitest related, jest --findRelatedTests). For an affected package that is
//           not touched: `pnpm install`, then its suite when that takes seconds, otherwise the
//           tests related to the files that import a changed dependency of its package.json.
//   Tier 2: type-check of the touched and the affected packages and of the packages that depend
//           on a changed library; ESLint on the changed files.
//   Tier 3: the checks that otherwise fail only in CI: leak-check.sh and gitleaks over the
//           branch's commits, the docs build, the API's OpenAPI and swagger documents, the
//           ChatGPT plugin package, the MCP Registry entry (server.json), and the migration
//           chain and snapshot on a scratch database.
// Every step runs, even after a failure; the exit code is 1 when any failed. After a lockfile
// change, "All passed" alone means that none of these checks that a changed dependency can break
// was left out: one that was has a NOT RUN row with the command for it. Test workers come
// from scripts/agent-env.mjs (cores divided by active worktrees).
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join, relative } from 'node:path';

import { agentEnv, repoRoot } from './agent-env.mjs';
import { createDatabase, databaseEnv, dropDatabase, scratchName } from './scratch-db.mjs';

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name, fallback) => {
  const at = args.indexOf(name);
  return at >= 0 && args[at + 1] ? args[at + 1] : fallback;
};
if (flag('--help') || flag('-h')) {
  console.log(readFileSync(new URL(import.meta.url), 'utf8').split('\n').filter((l) => l.startsWith('//')).map((l) => l.slice(3)).join('\n'));
  process.exit(0);
}
const DRY_RUN = flag('--dry-run');
const FULL = flag('--full');
const BASE_REF = option('--base', 'origin/develop');

const ROOT = repoRoot();
const env = agentEnv(ROOT);
const git = (...gitArgs) => execFileSync('git', gitArgs, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).trim();
const lines = (text) => text.split('\n').filter(Boolean);

// Part A of #316 may split the API suite into `test:unit` and `test:db`. A full run uses the
// first entry of this list whose scripts the package defines all of.
const FULL_SUITE_SCRIPTS = [['test:unit', 'test:db'], ['test']];

const CODE = /\.(c|m)?(j|t)sx?$/;
const LINTABLE = /\.(c|m)?(j|t)sx?$/;

// The most test files a lockfile change runs in one package. A dependency such as the logger or
// React reaches most of a suite; one worker takes about two seconds per API test file.
const MAX_LOCKFILE_TEST_FILES = 100;
// Dependencies of a library that its build does not use, so its dist/ is the same after a change.
const TEST_AND_LINT_TOOLS = /^(@?eslint|typescript-eslint|prettier|globals|@?vitest|fast-check|@tanstack\/(eslint-plugin-)?oracles)(\/|-|$)/;

/**
 * What each workspace package runs. `tests`: how tier 1 picks related tests ('vitest', 'jest',
 * 'script' to run its `test` script whole, or none). `lint`: 'files' (ESLint on the changed
 * files, with `lintArgs`), 'script' (its `lint` script whole) or none. `node`: a .nvmrc the
 * package's tooling must run under. `quick`: the whole `test` script takes seconds, so a lockfile
 * change runs all of it. A package missing here gets type-check and its `lint` script.
 */
const PACKAGES = {
  'apps/api': { tests: 'vitest', lint: 'files', lintEnv: { NODE_OPTIONS: '--max-old-space-size=4096' } },
  'apps/docs': { tests: 'vitest', lint: 'script', build: true, quick: true },
  'apps/landing': { tests: 'vitest', lint: 'files', lintPattern: /\.(c|m)?(j|t)sx?$|\.astro$/ },
  'apps/mobile': { tests: 'jest', lint: 'files', node: 'apps/mobile/.nvmrc' },
  'apps/web': { tests: 'vitest', lint: 'files', lintArgs: ['--max-warnings=0'] },
  'packages/react-email': { tests: 'script', library: true, quick: true },
  'packages/indexnow': { tests: 'vitest', lint: 'files', quick: true },
  'packages/shared': { tests: 'vitest', lint: 'files', library: true, quick: true },
};

// ---------------------------------------------------------------------------------------------
// The change.

let base;
try {
  base = git('merge-base', 'HEAD', BASE_REF);
} catch {
  console.error(`No merge base with ${BASE_REF}. Run \`git fetch origin develop\` (or pass --base <ref>).`);
  process.exit(2);
}
const commits = lines(git('rev-list', '--no-merges', `${base}..HEAD`)).length;
const changed = [...new Set([...lines(git('diff', '--name-only', '--no-renames', base)), ...lines(git('ls-files', '--others', '--exclude-standard'))])].sort();
const dirty = git('status', '--porcelain') !== '';
const exists = (file) => existsSync(join(ROOT, file));

const workspace = Object.fromEntries(
  ['apps', 'packages'].flatMap((group) =>
    readdirSync(join(ROOT, group), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && existsSync(join(ROOT, group, entry.name, 'package.json')))
      .map((entry) => {
        const dir = `${group}/${entry.name}`;
        const manifest = JSON.parse(readFileSync(join(ROOT, dir, 'package.json'), 'utf8'));
        return [dir, { dir, manifest, name: manifest.name, scripts: manifest.scripts ?? {}, ...(PACKAGES[dir] ?? { lint: 'script' }) }];
      }),
  ),
);
// Markdown (agent guides, READMEs) is no package change; the docs site's pages are .mdx.
const touched = Object.values(workspace)
  .map((pkg) => ({ ...pkg, files: changed.filter((file) => file.startsWith(`${pkg.dir}/`) && !file.endsWith('.md')) }))
  .filter((pkg) => pkg.files.length > 0);
const touchedNames = new Set(touched.map((pkg) => pkg.name));
const libraries = touched.filter((pkg) => pkg.library);
const dependsOn = (pkg, names) => Object.keys({ ...pkg.manifest.dependencies, ...pkg.manifest.devDependencies }).some((dep) => names.has(dep));
const libraryNames = new Set(libraries.map((pkg) => pkg.name));
const dependents = Object.values(workspace).filter((pkg) => !touchedNames.has(pkg.name) && dependsOn(pkg, libraryNames));

// What a lockfile change reaches. Only then is the lockfile parsed.
const lockfileChanged = changed.includes('pnpm-lock.yaml');
const installChanged = lockfileChanged || changed.includes('pnpm-workspace.yaml');
let affected = [];
let settingsChanged = false;
let importPattern;
let testScope;
if (lockfileChanged) {
  let lockfile;
  try {
    lockfile = await import('./lockfile-changes.mjs');
  } catch (error) {
    if (error?.code !== 'ERR_MODULE_NOT_FOUND') throw error;
    console.error('Reading pnpm-lock.yaml needs the root dependencies. Run `pnpm install` in this checkout first.');
    process.exit(2);
  }
  ({ importPattern, testScope } = lockfile);
  const atBase = (file) => (git('ls-tree', '--name-only', base, '--', file) ? git('show', `${base}:${file}`) : '');
  const now = (file) => (exists(file) ? readFileSync(join(ROOT, file), 'utf8') : '');
  try {
    const [before, after] = [atBase('pnpm-lock.yaml'), now('pnpm-lock.yaml')];
    affected = lockfile.affectedPackages(lockfile.parseLockfile(before), lockfile.parseLockfile(after));
    settingsChanged = lockfile.installSettings(before, atBase('pnpm-workspace.yaml')) !== lockfile.installSettings(after, now('pnpm-workspace.yaml'));
  } catch (error) {
    console.error(`Cannot compare pnpm-lock.yaml with the one at ${base.slice(0, 10)}: ${error instanceof Error ? error.message : error}`);
    process.exit(2);
  }
}
const affectedRoot = affected.find((change) => change.dir === '.');
const affectedPackages = affected.filter((change) => workspace[change.dir]).map((change) => ({ ...workspace[change.dir], change }));
// A library built by another tool, or from other dependencies, reaches the packages that import its dist/.
const rebuilt = new Set(affectedPackages.filter(({ library, change }) => library && [...change.direct, ...change.transitive].some((name) => !TEST_AND_LINT_TOOLS.test(name))).map((pkg) => pkg.name));
for (const pkg of Object.values(workspace)) {
  if (affectedPackages.some((other) => other.name === pkg.name) || !dependsOn(pkg, rebuilt)) continue;
  affectedPackages.push({ ...pkg, change: { direct: [], libraries: [...rebuilt].filter((name) => dependsOn(pkg, new Set([name]))), transitive: [] } });
}
// A touched package keeps the checks of its own files.
const affectedOnly = affectedPackages.filter((pkg) => !touchedNames.has(pkg.name));

const rootFiles = changed.filter((file) => !/^(apps|packages)\//.test(file));
const any = (pattern) => changed.some((file) => pattern.test(file));

// ---------------------------------------------------------------------------------------------
// The plan: a list of steps, each a command or a function.

const steps = [];
const childEnv = { ...process.env, VITEST_MAX_WORKERS: String(env.maxWorkers), WM_TEST_DB_PREFIX: env.dbPrefix };
const nodeMajor = Number(process.versions.node.split('.')[0]);
const commandExists = (cmd) => spawnSync('sh', ['-c', `command -v ${cmd}`], { stdio: 'ignore' }).status === 0;

/** Prefix that runs a command under the Node version a package's .nvmrc names. */
function nodeFor(pkg) {
  if (!pkg.node) return { prefix: [] };
  const wanted = readFileSync(join(ROOT, pkg.node), 'utf8').trim().replace(/^v/, '');
  if (Number(wanted.split('.')[0]) === nodeMajor) return { prefix: [] };
  if (commandExists('volta')) return { prefix: ['volta', 'run', '--node', wanted] };
  if (commandExists('fnm')) return { prefix: ['fnm', 'exec', `--using=${wanted}`] };
  return { note: `on Node ${nodeMajor}: no volta or fnm to switch to Node ${wanted}`, prefix: [] };
}

/** `covers`: the tasks a step runs whole, as `<package dir>:<script>`. `untested`: see notRun. */
function add(tier, label, command, options = {}) {
  steps.push({ tier, label, command, ...options });
}
const covers = (pkg, script) => ({ covers: [`${pkg.dir}:${script}`] });
const isCovered = (pkg, script) => steps.some((step) => step.covers?.includes(`${pkg.dir}:${script}`));
const skip = (tier, label, reason) => steps.push({ tier, label, skip: reason });
const shortName = (pkg) => pkg.name.replace('@wondermoney/', '');
/** A row for something a lockfile change can break that this run leaves out. `what` names it in the last line. */
const notRun = (tier, label, what, reason, command) => steps.push({ tier, label, skip: `NOT RUN, ${reason}: ${command}`, untested: what });

function cmd(pkg, argv, extra = {}) {
  const { prefix, note } = nodeFor(pkg);
  return { argv: [...prefix, ...argv], cwd: join(ROOT, pkg.dir), env: extra.env, note };
}

const inPkg = (pkg, file) => relative(pkg.dir, file);
const existing = (pkg) => pkg.files.filter(exists);

// Tier 1: related tests, after rebuilding a changed library the apps import from its dist/.
// A lockfile change first brings node_modules up to date: without that the checks would pass
// against the old versions. It also fails, as CI does, when the lockfile misses a manifest change.
if (installChanged) {
  const foreign = foreignModules();
  add(1, 'install', installDependencies, { plan: foreign.length > 0 ? `fails: ${foreign.join(', ')} belongs to another checkout` : 'pnpm install --frozen-lockfile' });
}
if (libraries.length > 0 || affectedOnly.some((pkg) => pkg.library)) {
  add(1, 'build:lib', { argv: ['pnpm', 'build:lib'], cwd: ROOT });
}
const sourcesOf = (pkg) => existing(pkg).filter((file) => CODE.test(file) || file.endsWith('.json')).map((file) => inPkg(pkg, file));
for (const pkg of touched) {
  const label = `${pkg.name.replace('@wondermoney/', '')}: related tests`;
  const sources = sourcesOf(pkg);
  if (pkg.tests === 'script') {
    if (pkg.scripts.test) add(1, `${pkg.name.replace('@wondermoney/', '')}: test`, cmd(pkg, ['pnpm', 'run', 'test']), covers(pkg, 'test'));
    continue;
  }
  if (!pkg.tests) continue;
  if (sources.length === 0) {
    skip(1, label, 'no changed source files');
    continue;
  }
  if (pkg.tests === 'vitest') {
    add(1, label, cmd(pkg, ['pnpm', 'exec', 'vitest', 'related', '--run', '--passWithNoTests', ...sources]),
      // vitest runs every test when a package.json is among the files.
      sources.includes('package.json') && pkg.scripts.test === 'vitest run' ? covers(pkg, 'test') : {});
  } else if (pkg.tests === 'jest') {
    add(1, label, cmd(pkg, ['pnpm', 'exec', 'jest', '--findRelatedTests', ...sources, '--passWithNoTests', `--maxWorkers=${env.maxWorkers}`]));
  }
}

// The oracles (`*.oracle.ts`), which no `test` script loads: the related ones, and all of them when
// a dependency changed, which can stop a file from loading.
for (const pkg of [...touched, ...affectedOnly].filter((other) => other.scripts['test:oracles'])) {
  const label = `${pkg.name.replace('@wondermoney/', '')}: oracles`;
  if (FULL || affectedPackages.some((other) => other.name === pkg.name)) {
    add(1, label, cmd(pkg, ['pnpm', 'run', 'test:oracles']), covers(pkg, 'test:oracles'));
  } else if (sourcesOf(pkg).length > 0) {
    add(1, label, cmd(pkg, ['pnpm', 'exec', 'vitest', 'related', '--run', '--passWithNoTests', '--config', 'vitest.oracle.config.ts', ...sourcesOf(pkg)]));
  }
}

/** How to run a package's whole `test` script. */
const suiteCommand = (pkg) => `pnpm --filter ${pkg.name} test`;
const listed = (names) => (names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(', '));

for (const pkg of FULL ? [] : affectedOnly) {
  const { direct, libraries: built } = pkg.change;
  if (!pkg.scripts.test) continue;
  const label = `${shortName(pkg)}: tests (lockfile)`;
  const what = `${shortName(pkg)} tests`;
  const pattern = pkg.quick ? null : importPattern(direct);
  const importers = pattern
    ? lines(git('ls-files', '--cached', '--others', '--exclude-standard', '--', pkg.dir))
        .filter((file) => (CODE.test(file) || file.endsWith('.astro')) && exists(file) && pattern.test(readFileSync(join(ROOT, file), 'utf8')))
        .map((file) => inPkg(pkg, file))
    : [];
  const scope = testScope(pkg.change, { quick: pkg.quick, importers });
  if (scope === 'suite') {
    add(1, label, cmd(pkg, ['pnpm', 'run', 'test']), covers(pkg, 'test'));
  } else if (scope === 'none') {
    notRun(1, label, what, built ? `${listed(built)} may build differently` : direct.length > 0 ? `no source file imports ${listed(direct)}` : 'only packages below its dependencies changed', suiteCommand(pkg));
  } else {
    add(1, label, (run) => lockfileTests(run, pkg, importers), {
      plan: `(${pkg.dir}) tests related to the ${importers.length} file${importers.length === 1 ? '' : 's'} importing ${listed(direct)}; above ${MAX_LOCKFILE_TEST_FILES} test files not run: ${suiteCommand(pkg)}`,
      untested: `the other ${what}`,
    });
  }
}
if (affectedRoot) {
  const tests = ['.atlas', '.github/scripts', 'scripts', 'scripts/qa'].flatMap((dir) => readdirSync(join(ROOT, dir)).filter((name) => name.endsWith('.test.mjs')).map((name) => `${dir}/${name}`));
  add(1, 'root tools: tests (lockfile)', { argv: [process.execPath, '--test', ...tests], cwd: ROOT });
  notRun(1, 'root tools (lockfile)', 'what the root tools drive', 'turbo tasks, knip, lint-staged and the husky hooks', 'pnpm turbo run type-check lint test build && pnpm knip && pnpm exec lint-staged');
}
if (installChanged && (affected.length === 0 || settingsChanged)) {
  notRun(1, 'install settings', 'the changed install settings', affected.length === 0 ? 'every package resolves to the same versions' : 'they reach every package', 'pnpm turbo run type-check lint test build');
}
if (FULL) {
  for (const pkg of [...touched, ...affectedOnly]) {
    const short = pkg.name.replace('@wondermoney/', '');
    if (pkg.tests === 'jest') {
      add(1, `${short}: full suite`, cmd(pkg, ['pnpm', 'exec', 'jest', `--maxWorkers=${env.maxWorkers}`]), covers(pkg, 'test'));
      continue;
    }
    if (isCovered(pkg, 'test') && pkg.tests === 'script') continue; // tier 1 already ran its whole `test`
    const scripts = FULL_SUITE_SCRIPTS.find((set) => set.every((name) => pkg.scripts[name]));
    for (const script of scripts ?? []) add(1, `${short}: full suite (${script})`, cmd(pkg, ['pnpm', 'run', script]), script === scripts.at(-1) ? covers(pkg, 'test') : {});
  }
}
// A touched package runs what its own files call for, which can miss a test of a dependency that changed.
for (const pkg of affectedPackages) {
  const planned = steps.some((step) => step.untested && step.label === `${shortName(pkg)}: tests (lockfile)`);
  if (pkg.scripts.test && !planned && !isCovered(pkg, 'test')) {
    notRun(1, `${shortName(pkg)}: tests (lockfile)`, `${shortName(pkg)} tests`, 'only the tests of its changed files ran', suiteCommand(pkg));
  }
  if (pkg.scripts['test:db'] && isCovered(pkg, 'test') && !process.env.TEST_POSTGRES_URL) {
    notRun(1, `${shortName(pkg)}: database tests (lockfile)`, `${shortName(pkg)} database tests`, 'TEST_POSTGRES_URL is not set', `TEST_POSTGRES_URL=<server> pnpm --filter ${pkg.name} test:db`);
  }
}

// Tier 2: type-check, lint.
const dependentNames = new Set(dependents.map((pkg) => pkg.name));
for (const pkg of [...touched, ...dependents, ...affectedOnly.filter((other) => !dependentNames.has(other.name))]) {
  const short = pkg.name.replace('@wondermoney/', '');
  const why = touchedNames.has(pkg.name) ? '' : dependentNames.has(pkg.name) ? ' (dependent)' : ' (lockfile)';
  if (pkg.scripts['type-check']) add(2, `${short}: type-check${why}`, cmd(pkg, ['pnpm', 'run', 'type-check']));
}
for (const pkg of touched) {
  const short = pkg.name.replace('@wondermoney/', '');
  if (pkg.lint === 'script' && pkg.scripts.lint) {
    add(2, `${short}: lint`, cmd(pkg, ['pnpm', 'run', 'lint']), covers(pkg, 'lint'));
  } else if (pkg.lint === 'files') {
    const files = existing(pkg).filter((file) => (pkg.lintPattern ?? LINTABLE).test(file)).map((file) => inPkg(pkg, file));
    if (files.length === 0) skip(2, `${short}: lint`, 'no changed lintable files');
    else add(2, `${short}: lint (${files.length} file${files.length === 1 ? '' : 's'})`, cmd(pkg, ['pnpm', 'exec', 'eslint', '--no-warn-ignored', ...(pkg.lintArgs ?? []), ...files], { env: pkg.lintEnv }));
  }
}

// Tier 3: CI-only checks.
if (any(/^scripts\/(lockfile-changes|verify-changed|vitest-related-count)(\.test)?\.mjs$/)) {
  add(3, 'verify:changed tests', { argv: [process.execPath, '--test', 'scripts/lockfile-changes.test.mjs', 'scripts/verify-changed.test.mjs'], cwd: ROOT });
}
if (any(/^(scripts\/qa\/|apps\/(api|web)\/scripts\/qa-server\.mjs$)/)) {
  const tests = readdirSync(join(ROOT, 'scripts/qa')).filter((name) => name.endsWith('.test.mjs')).map((name) => 'scripts/qa/' + name);
  add(3, 'QA environment tests', { argv: [process.execPath, '--test', ...tests], cwd: ROOT });
}
if (any(/^(\.github\/scripts\/ci-scope(\.test)?\.mjs|\.github\/workflows\/ci\.yml)$/)) {
  add(3, 'CI path classification', { argv: [process.execPath, '--test', '.github/scripts/ci-scope.test.mjs'], cwd: ROOT });
}
if (any(/^(\.atlas\/|apps\/(web|mobile|api)\/|packages\/shared\/|\.github\/workflows\/ci\.yml$|scripts\/verify-changed\.mjs$|package\.json$|pnpm-lock\.yaml$)/)) {
  add(3, 'screen and journey catalog', { argv: [process.execPath, '.atlas/catalog.mjs', '--base', base], cwd: ROOT });
  if (any(/^\.atlas\/.*\.mjs$/)) add(3, 'catalog tests', { argv: [process.execPath, '--test', '.atlas/catalog.test.mjs'], cwd: ROOT });
}
const range = commits > 0 ? `${base}..HEAD` : '';
add(3, 'leak check', { argv: ['.github/scripts/leak-check.sh', ...(range ? [range] : [])], cwd: ROOT });
if (!commandExists('gitleaks')) skip(3, 'gitleaks', 'gitleaks is not installed');
else if (!range) skip(3, 'gitleaks', 'no commits on the branch yet');
else add(3, 'gitleaks', { argv: ['gitleaks', 'git', '.', '--config', '.gitleaks.toml', '--redact', '--no-banner', '--exit-code', '1', `--log-opts=--no-merges ${range}`], cwd: ROOT });

const api = workspace['apps/api'];
const docs = workspace['apps/docs'];
if (touchedNames.has(docs?.name)) add(3, 'docs build', cmd(docs, ['pnpm', 'run', 'build']), covers(docs, 'build'));
if (any(/^apps\/api\/src\/(routes|validators|openapi)\/|^apps\/docs\/openapi\//)) {
  add(3, 'api: openapi --check', cmd(api, ['pnpm', 'run', 'openapi', '--', '--check']), covers(api, 'openapi'));
}
if (any(/^integrations\/chatgpt-plugin\/|^apps\/api\/src\/services\/(ai-tools|mcp)\/|^apps\/api\/scripts\/chatgpt-plugin\.ts$/)) {
  add(3, 'api: chatgpt plugin package', cmd(api, ['pnpm', 'run', 'chatgpt-plugin:check']), covers(api, 'chatgpt-plugin:check'));
}
if (any(/^server\.json$|^render\.yaml$|^integrations\/(mcp-registry\/|chatgpt-plugin\/mcp\.json$)|^apps\/api\/scripts\/mcp-registry\.ts$/)) {
  add(3, 'api: MCP Registry entry', cmd(api, ['pnpm', 'run', 'mcp-registry:check']), covers(api, 'mcp-registry:check'));
}
if (any(/^apps\/api\/src\/(routes|validators|controller)\/|^apps\/api\/src\/app\.ts$|^apps\/api\/src\/generated\/swagger\.json$/)) {
  add(3, 'api: swagger is current', swaggerCheck, covers(api, 'swagger'));
}
if (any(/^apps\/api\/src\/database\/(migrations|entity)\/|^apps\/api\/src\/mikro-orm\.config\.ts$/)) {
  if (process.env.TEST_POSTGRES_URL) add(3, 'api: migrations and snapshot', migrationCheck, covers(api, 'migrate:dev:check'));
  else skip(3, 'api: migrations and snapshot', 'TEST_POSTGRES_URL is not set');
}
// The API's steps above follow its changed files; a dependency can change their result too.
if (affectedPackages.some((pkg) => pkg.dir === 'apps/api')) {
  const run = `pnpm --filter ${api.name}`;
  for (const [script, label, what, command] of [
    ['openapi', 'openapi --check', 'API documents', `${run} openapi -- --check`],
    ['swagger', 'swagger is current', 'API documents', `${run} swagger && git diff --exit-code apps/api/src/generated/swagger.json`],
    ['chatgpt-plugin:check', 'chatgpt plugin package', 'API documents', `${run} chatgpt-plugin:check`],
    ['mcp-registry:check', 'MCP Registry entry', 'API documents', `${run} mcp-registry:check`],
    ['migrate:dev:check', 'migrations and snapshot', 'API migrations', `env $(node scripts/scratch-db.mjs create mig) ${run} migrate:dev && env $(node scripts/scratch-db.mjs env mig) ${run} migrate:dev:check && node scripts/scratch-db.mjs drop mig`],
  ]) {
    if (!isCovered(api, script)) notRun(3, `api: ${label} (lockfile)`, what, 'CI has it', command);
  }
}
// Lint and builds run for a touched package at most, and lint often on its changed files alone.
for (const [script, name] of [['lint', 'lint'], ['build', 'builds']]) {
  const missing = affectedPackages.filter((pkg) => pkg.scripts[script] && !isCovered(pkg, script));
  if (missing.length > 0) notRun(3, `${name} (lockfile)`, name, 'CI has them', `pnpm turbo run ${script} ${missing.map((pkg) => `--filter=${pkg.name}`).join(' ')}`);
}

// ---------------------------------------------------------------------------------------------
// Checks that need more than one command. `run` runs one and tells whether it passed.

/** The node_modules an install would write to in another checkout: a symlink, or below one. */
function foreignModules() {
  const root = realpathSync(ROOT);
  return ['.', ...Object.keys(workspace)].map((dir) => join(dir, 'node_modules')).filter((path) => {
    const stat = lstatSync(join(ROOT, path), { throwIfNoEntry: false });
    return stat && (stat.isSymbolicLink() || relative(root, realpathSync(join(ROOT, path))).startsWith('..'));
  });
}

/** Installs, unless that would change another checkout. Then nothing after it runs: pnpm installs by itself before any script. */
function installDependencies(run) {
  const foreign = foreignModules();
  if (foreign.length === 0) return run({ argv: ['pnpm', 'install', '--frozen-lockfile'], cwd: ROOT });
  console.error(`${foreign.join(', ')}: a symlink, or outside this checkout. Installing the changed lockfile would change the checkout it belongs to. Remove it, run \`pnpm install\` here, and run this again.`);
  return { stop: `${foreign.join(', ')} belongs to another checkout` };
}

/** Runs the tests that reach `files`, or none when they are too many: { skip } says so. */
function lockfileTests(run, pkg, files) {
  const count = cmd(pkg, pkg.tests === 'jest' ? ['pnpm', 'exec', 'jest', '--listTests', '--findRelatedTests', ...files] : [process.execPath, join(ROOT, 'scripts/vitest-related-count.mjs'), ...files]);
  const output = run.output(count);
  if (output === null) return false;
  const total = pkg.tests === 'jest' ? lines(output).filter((line) => line.startsWith('/')).length : Number(/^related test files: (\d+)$/m.exec(output)?.[1] ?? Number.NaN);
  if (Number.isNaN(total)) {
    console.error(`No count of the related test files in: ${output}`);
    return false;
  }
  const untested = `${shortName(pkg)} tests`;
  if (total === 0) return { skip: `NOT RUN, no test reaches the files that import a changed dependency: ${suiteCommand(pkg)}`, untested };
  if (total > MAX_LOCKFILE_TEST_FILES) return { skip: `NOT RUN, ${total} related test files (limit ${MAX_LOCKFILE_TEST_FILES}): ${suiteCommand(pkg)}`, untested };
  const related = pkg.tests === 'jest' ? ['jest', '--findRelatedTests', ...files, `--maxWorkers=${env.maxWorkers}`] : ['vitest', 'related', '--run', ...files];
  return run(cmd(pkg, ['pnpm', 'exec', ...related])) && { note: `${total} related test files; all of them: ${suiteCommand(pkg)}` };
}

/** Regenerates swagger.json the way CI does; a change means the committed one was stale. */
function swaggerCheck(run) {
  const file = join(ROOT, 'apps/api/src/generated/swagger.json');
  const before = existsSync(file) ? readFileSync(file, 'utf8') : '';
  if (!run(cmd(api, ['pnpm', 'run', 'swagger']))) return false;
  if (readFileSync(file, 'utf8') === before) return true;
  console.error('apps/api/src/generated/swagger.json was stale. It is regenerated in place: review and commit it.');
  return false;
}

/** Applies the whole chain to a scratch database, then checks the snapshot, as CI's API job does. */
async function migrationCheck(run) {
  const database = scratchName('migrations');
  const migrations = () => git('status', '--porcelain', '--', 'apps/api/src/database/migrations');
  await createDatabase(database);
  try {
    const dbEnv = databaseEnv(database);
    const before = migrations();
    if (!run(cmd(api, ['pnpm', 'run', 'migrate:dev'], { env: dbEnv }))) return false;
    if (migrations() !== before) {
      console.error('Applying the migrations changed src/database/migrations: migration apply must not write the snapshot.');
      return false;
    }
    if (!run(cmd(api, ['pnpm', 'run', 'migrate:dev:check'], { env: dbEnv }))) {
      console.error('The snapshot does not match the entities: regenerate it (.claude/skills/verify-changed/SKILL.md, "Migrations").');
      return false;
    }
    return true;
  } finally {
    await dropDatabase(database);
  }
}

// ---------------------------------------------------------------------------------------------
// Run.

const show = (command) => `${command.cwd === ROOT ? '' : `(${relative(ROOT, command.cwd)}) `}${command.env ? `${Object.keys(command.env).join(' ')}=… ` : ''}${command.argv.join(' ')}`;

console.log(`Base: ${BASE_REF} at ${base.slice(0, 10)} · ${commits} commit${commits === 1 ? '' : 's'} · ${changed.length} changed file${changed.length === 1 ? '' : 's'}${dirty ? ' (working tree not clean)' : ''}`);
console.log(`Packages: ${touched.map((pkg) => `${pkg.name} (${pkg.files.length})`).join(', ') || 'none'}${rootFiles.length ? ` · ${rootFiles.length} outside apps/ and packages/` : ''}`);
console.log(`Lanes: ${env.lanes} (${env.lanesSource}) · test workers: ${env.maxWorkers} (${env.maxWorkersSource}) · scratch database prefix: ${env.dbPrefix}`);
if (affected.length > 0) {
  const parts = affected.map(({ dir, direct, transitive }) => {
    const reasons = [...(direct.length > 0 ? [listed(direct)] : []), ...(transitive.length > 0 ? [`below ${listed(transitive)}`] : [])];
    return `${workspace[dir]?.name ?? 'root'} (${reasons.join('; ')})`;
  });
  console.log(`Lockfile: resolves differently for ${parts.join(', ')}`);
}
if (dirty) console.log('Note: gitleaks and the leak check read commits; commit before the last run.');

if (DRY_RUN) {
  for (const step of steps) {
    const what = step.skip ? `skip: ${step.skip}` : step.plan ? step.plan : typeof step.command === 'function' ? `${step.command.name} (see scripts/verify-changed.mjs)` : show(step.command);
    console.log(`  [${step.tier}] ${step.label.padEnd(44)} ${what}`);
  }
  process.exit(0);
}

const results = [];
let stopped;
function runCommand(command) {
  if (command.note) console.log(`note: ${command.note}`);
  console.log(`$ ${show(command)}`);
  const result = spawnSync(command.argv[0], command.argv.slice(1), { cwd: command.cwd, env: { ...childEnv, ...command.env }, stdio: 'inherit' });
  if (result.error) console.error(result.error.message);
  return result.status === 0;
}
/** Runs a command for its output, or null when it fails. */
runCommand.output = (command) => {
  if (command.note) console.log(`note: ${command.note}`);
  console.log(`$ ${show(command)}`);
  const result = spawnSync(command.argv[0], command.argv.slice(1), { cwd: command.cwd, encoding: 'utf8', env: { ...childEnv, ...command.env }, maxBuffer: 64 * 1024 * 1024 });
  if (result.status === 0) return result.stdout;
  console.error(result.error?.message ?? `${result.stdout}${result.stderr}`);
  return null;
};
for (const step of steps) {
  if (stopped) {
    results.push({ ...step, note: `not run: ${stopped}`, seconds: 0, status: 'skip' });
    continue;
  }
  if (step.skip) {
    results.push({ ...step, status: 'skip', note: step.skip, seconds: 0 });
    continue;
  }
  console.log(`\n── [tier ${step.tier}] ${step.label}`);
  const started = Date.now();
  let ok;
  try {
    ok = typeof step.command === 'function' ? await step.command(runCommand) : runCommand(step.command);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    ok = false;
  }
  const seconds = (Date.now() - started) / 1000;
  stopped = ok?.stop;
  if (ok?.skip) results.push({ ...step, note: ok.skip, seconds, status: 'skip', untested: ok.untested });
  else results.push({ ...step, note: stopped ?? ok?.note ?? step.command.note, seconds, status: ok && !stopped ? 'pass' : 'FAIL' });
}

console.log('\nverify:changed');
for (const r of results) {
  console.log(`  ${r.status.padEnd(5)} [${r.tier}] ${r.label.padEnd(44)} ${r.seconds ? `${r.seconds.toFixed(0).padStart(4)}s` : '     '}${r.note ? `  ${r.note}` : ''}`);
}
const failed = results.filter((r) => r.status === 'FAIL').length;
const total = results.reduce((sum, r) => sum + r.seconds, 0);
const untested = [...new Set(results.map((r) => r.untested).filter(Boolean))];
if (untested.length > 0) console.log(`The dependency change was only partly tested. Not run: ${untested.join(', ')} (commands above).`);
console.log(failed ? `${failed} failed, ${total.toFixed(0)}s` : `All passed${untested.length > 0 ? ' (only what ran)' : ''}, ${total.toFixed(0)}s. Push and let CI run the full suites.`);
process.exit(failed ? 1 : 0);
