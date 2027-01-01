// Runs verify-changed.mjs in a small copy of this workspace, with stand-ins for pnpm, vitest and
// gitleaks, and reads its plan, its summary and its last line. The rule under test: after a
// lockfile change, a plain "All passed" means that nothing a changed dependency can break was left out.
import './qa/clear-git-env.mjs';

import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPTS = dirname(fileURLToPath(import.meta.url));
const TEMP = realpathSync(mkdtempSync(join(tmpdir(), 'verify-changed-')));
after(() => rmSync(TEMP, { force: true, recursive: true }));

// The dependencies are made up, the scripts are the real ones: a step or a printed command that
// names a script nobody has must fail here.
const repository = (file) => JSON.parse(readFileSync(join(SCRIPTS, '..', file), 'utf8'));
const DEPENDENCIES = {
  'apps/api': { dependencies: { '@wondermoney/shared': 'workspace:*', pino: '^1.0.0' } },
  'apps/docs': { dependencies: { next: '^1.0.0' } },
  'apps/mobile': { dependencies: { '@wondermoney/shared': 'workspace:*', expo: '^1.0.0' } },
  'apps/web': { dependencies: { geist: '^1.0.0', next: '^1.0.0' } },
  'packages/react-email': { dependencies: { '@react-email/render': '^1.0.0' } },
  'packages/shared': { dependencies: { papaparse: '^1.0.0' }, devDependencies: { eslint: '^1.0.0', tsup: '^1.0.0' } },
};
const MANIFESTS = Object.fromEntries(Object.entries(DEPENDENCIES).map(([dir, dependencies]) => [dir, { name: `@wondermoney/${dir.split('/')[1]}`, ...dependencies, scripts: repository(`${dir}/package.json`).scripts }]));
const ROOT_TOOLS = { devDependencies: { turbo: '^1.0.0', yaml: '^1.0.0' } };
const ROOT_MANIFEST = repository('package.json');
const TURBO_TASKS = Object.keys(repository('turbo.json').tasks);

/** The lockfile of MANIFESTS, with every package at 1.0.0 but for `versions`; `tarballs` changes an integrity alone. */
function lockfile({ pnpm = '12.6.0', settings = 'autoInstallPeers: true', tarballs = {}, versions = {} } = {}) {
  const names = new Set();
  const group = (title, deps, dir) =>
    Object.keys(deps ?? {}).length === 0
      ? ''
      : `    ${title}:\n${Object.entries(deps).map(([name, range]) => {
          const linked = range.startsWith('workspace:');
          if (!linked) names.add(name);
          const version = linked ? `link:${dir === '.' ? '' : '../../'}packages/${name.split('/')[1]}` : (versions[name] ?? '1.0.0');
          return `      '${name}':\n        specifier: ${range}\n        version: ${version}\n`;
        }).join('')}`;
  const importers = Object.entries({ '.': ROOT_TOOLS, ...MANIFESTS }).map(([dir, manifest]) => `  ${dir}:\n${group('dependencies', manifest.dependencies, dir)}${group('devDependencies', manifest.devDependencies, dir)}`).join('\n');
  const key = (name) => `'${name}@${versions[name] ?? '1.0.0'}'`;
  const packages = [...names].map((name) => `  ${key(name).replace(/\(.*\)/, '')}:\n    resolution: {integrity: sha512-${tarballs[name] ?? name}}\n`).join('\n');
  const snapshots = [...names].map((name) => `  ${key(name)}: {}\n`).join('\n');
  return `---
lockfileVersion: '9.0'

importers:

  .:
    packageManagerDependencies:
      pnpm:
        specifier: ${pnpm}
        version: ${pnpm}

---
lockfileVersion: '9.0'

settings:
  ${settings}

importers:

${importers}
packages:

${packages}
snapshots:

${snapshots}`;
}

const TEMPLATE = join(TEMP, 'template');
const BIN = join(TEMP, 'bin');
const GIT_ENV = { GIT_AUTHOR_EMAIL: 'test@example.com', GIT_AUTHOR_NAME: 'test', GIT_COMMITTER_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'test', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' };

function write(root, files) {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
}
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

write(TEMPLATE, {
  '.atlas/catalog.mjs': '',
  '.github/scripts/leak-check.sh': '#!/bin/sh\n',
  '.gitignore': 'node_modules\npnpm.log\n',
  'apps/api/src/generated/swagger.json': '{}\n',
  'apps/api/src/logger.ts': "import pino from 'pino';\n",
  'apps/mobile/.nvmrc': process.version,
  'apps/mobile/src/app.ts': "import 'expo';\n",
  'apps/web/lib/font.ts': "import { Font } from 'geist/font';\n",
  // As many related test files as RELATED says, for scripts/vitest-related-count.mjs.
  'node_modules/vitest/index.js': '',
  'node_modules/vitest/node.js': `exports.createVitest = async () => ({ close: async () => {}, getRelevantTestSpecifications: async () => Array.from({ length: Number(process.env.RELATED ?? 3) }, (_, i) => ({ moduleId: i })) });\n`,
  'package.json': json({ name: 'wondermoney', ...ROOT_TOOLS, scripts: ROOT_MANIFEST.scripts }),
  'pnpm-lock.yaml': lockfile(),
  'pnpm-workspace.yaml': 'packages:\n  - apps/*\n  - packages/*\nnodeLinker: hoisted\n',
  'scripts/qa/root.test.mjs': '',
  ...Object.fromEntries(Object.entries(MANIFESTS).map(([dir, manifest]) => [`${dir}/package.json`, json(manifest)])),
});
chmodSync(join(TEMPLATE, '.github/scripts/leak-check.sh'), 0o755);
for (const name of ['agent-env.mjs', 'lockfile-changes.mjs', 'scratch-db.mjs', 'verify-changed.mjs', 'vitest-related-count.mjs']) cpSync(join(SCRIPTS, name), join(TEMPLATE, 'scripts', name));
symlinkSync(dirname(createRequire(import.meta.url).resolve('yaml/package.json')), join(TEMPLATE, 'node_modules/yaml'));
for (const args of [['init', '-q', '-b', 'develop'], ['add', '-A'], ['commit', '-qm', 'base']]) execFileSync('git', args, { cwd: TEMPLATE, env: { ...process.env, ...GIT_ENV } });
write(BIN, {
  gitleaks: '#!/bin/sh\n',
  // Records what it is asked, and fails on a script the package does not have, as pnpm does.
  // jest --listTests gets one test file.
  pnpm: `#!${process.execPath}
const { appendFileSync, readFileSync } = require('node:fs');
const args = process.argv.slice(2);
appendFileSync(process.env.PNPM_LOG, \`\${require('node:path').basename(process.cwd())}: \${args.join(' ')}\\n\`);
const script = args[0] === 'run' ? args[1] : args[0];
if (args.includes('--listTests')) console.log(process.cwd() + '/a.test.ts');
else if (!['exec', 'install'].includes(script) && !(script in (JSON.parse(readFileSync('package.json', 'utf8')).scripts ?? {}))) {
  console.error('ERR_PNPM_NO_SCRIPT Missing script: ' + script);
  process.exit(1);
}
`,
});
for (const name of ['gitleaks', 'pnpm']) chmodSync(join(BIN, name), 0o755);

/** Fails on a printed command that names a script, turbo task, tool or file this repository does not have. */
function assertCommands(text) {
  for (const line of text.split('\n').filter((row) => /NOT RUN|not run: pnpm|all of them:/.test(row) && !row.startsWith('The dependency change'))) {
    const commands = line.match(/\b(?:pnpm|node scripts\/)[^&]*/g) ?? [];
    assert.ok(commands.length > 0, `no command in: ${line}`);
    for (const command of commands) {
      const [tool, ...words] = command.replace(/\).*$/, '').trim().split(/\s+/);
      const filters = words.filter((word) => word.startsWith('--filter=')).map((word) => word.slice('--filter='.length));
      const scriptsOf = (name) => Object.values(MANIFESTS).find((manifest) => manifest.name === name)?.scripts ?? {};
      if (tool === 'node') assert.ok(existsSync(join(SCRIPTS, '..', words[0])), command);
      else if (words[0] === '--filter') assert.ok(words[2] in scriptsOf(words[1]), command);
      else if (words[0] === 'turbo') {
        const tasks = words.slice(2).filter((word) => !word.startsWith('--'));
        assert.ok(words[1] === 'run' && tasks.length > 0 && tasks.every((task) => TURBO_TASKS.includes(task)), command);
        for (const name of filters) assert.ok(tasks.every((task) => task in scriptsOf(name)), command);
      } else if (words[0] === 'exec') assert.ok(words[1] in ROOT_MANIFEST.devDependencies, command);
      else assert.ok(words[0] in ROOT_MANIFEST.scripts, command);
    }
  }
}

let copies = 0;
/** Commits `files` on a copy of the workspace, lets `arrange` change the checkout, and runs the script. */
async function verify(files, { args = [], arrange, env = {} } = {}) {
  const root = join(TEMP, `run-${(copies += 1)}`);
  cpSync(TEMPLATE, root, { recursive: true, verbatimSymlinks: true });
  write(root, files);
  const runEnv = { ...process.env, ...GIT_ENV, PATH: `${BIN}${delimiter}${process.env.PATH}`, PNPM_LOG: join(root, 'pnpm.log'), TEST_POSTGRES_URL: 'postgres://localhost/test', ...env };
  delete runEnv.NODE_TEST_CONTEXT;
  execFileSync('git', ['commit', '-qam', 'change'], { cwd: root, env: runEnv });
  arrange?.(root);
  const { code, output, stdout } = await new Promise((done) => {
    execFile(process.execPath, ['scripts/verify-changed.mjs', '--base', 'HEAD~1', ...args], { cwd: root, env: runEnv }, (error, stdout, stderr) => done({ code: error?.code ?? 0, output: stdout + stderr, stdout }));
  });
  assertCommands(stdout);
  const summary = stdout.slice(stdout.indexOf('\nverify:changed\n') + 1).trim().split('\n');
  const row = (label) => summary.find((line) => line.includes(`] ${label} `)) ?? '';
  return { code, last: summary.at(-1), output, pnpm: existsSync(runEnv.PNPM_LOG) ? readFileSync(runEnv.PNPM_LOG, 'utf8') : '', row, summary: summary.join('\n') };
}
const API_CHECKS = ['API documents', 'API migrations'];
const lock = (options) => ({ 'pnpm-lock.yaml': lockfile(options) });
/** The run passed, left `names` out and says so in its rows and at the end. */
function partly(run, names) {
  assert.equal(run.code, 0, run.output);
  assert.match(run.last, /^All passed \(only what ran\)/);
  const line = run.summary.split('\n').at(-2);
  assert.equal(line, `The dependency change was only partly tested. Not run: ${names.join(', ')} (commands above).`);
}

test('verify:changed', { concurrency: 4 }, async (t) => {
  const it = (name, run) => t.test(name, run);
  await Promise.all([
    it('without a dependency change nothing is installed and the last line is plain', async () => {
      const run = await verify({ 'apps/web/lib/font.ts': 'export {};\n' });
      assert.match(run.last, /^All passed, \d+s\. Push/);
      assert.doesNotMatch(run.summary, /install|lockfile|NOT RUN/);
      assert.doesNotMatch(run.pnpm, /install/);
    }),
    it('a changed source runs the oracles it reaches, a changed dependency all of them', async () => {
      const source = { 'apps/api/src/logger.ts': "import 'pino';\n" };
      const config = '--config vitest.oracle.config.ts';
      const changed = await verify(source);
      assert.match(changed.pnpm, new RegExp(`api: exec vitest related --run --passWithNoTests ${config} src/logger\\.ts\\n`));
      assert.match(changed.row('api: oracles'), /^\s+pass/);
      for (const run of [await verify(source, { args: ['--full'] }), await verify({ ...source, ...lock({ versions: { pino: '1.1.0' } }) }), await verify(lock({ versions: { pino: '1.1.0' } }))]) {
        assert.equal(run.pnpm.match(/api: run test:oracles\n/g)?.length, 1);
        assert.ok(!run.pnpm.includes(config));
      }
      // A package without oracles has no row.
      assert.equal((await verify({ 'apps/web/lib/font.ts': 'export {};\n' })).row('web: oracles'), '');
    }),
    it('a lockfile-only change installs, type-checks and runs related tests, and names the rest', async () => {
      const run = await verify(lock({ tarballs: { geist: 'other' } }));
      partly(run, ['the other web tests', 'lint', 'builds']);
      assert.match(run.pnpm, /: install --frozen-lockfile\n[^]*web: exec vitest related --run lib\/font\.ts\n[^]*web: run type-check/);
      assert.match(run.row('builds (lockfile)'), /pnpm turbo run build --filter=@wondermoney\/web$/);
    }),
    it('too many related tests are named instead of run', async () => {
      const run = await verify(lock({ versions: { pino: '1.1.0' } }), { env: { RELATED: '101' } });
      partly(run, ['api tests', ...API_CHECKS, 'lint', 'builds']);
      assert.match(run.row('api: tests (lockfile)'), /NOT RUN, 101 related test files \(limit 100\): pnpm --filter @wondermoney\/api test$/);
      assert.doesNotMatch(run.pnpm, /vitest related/);
    }),
    it('--full runs the tests of an affected package that is not touched, react-email included', async () => {
      const run = await verify(lock({ tarballs: { '@react-email/render': 'other' } }), { args: ['--full'] });
      partly(run, ['builds']);
      assert.match(run.row('react-email: full suite (test)'), /^\s+pass/);
      assert.equal(run.pnpm.match(/react-email: run test\n/g)?.length, 1);
    }),
    it('--full without a database names the database tests', async () => {
      const run = await verify(lock({ versions: { pino: '1.1.0' } }), { args: ['--full'], env: { TEST_POSTGRES_URL: '' } });
      partly(run, ['api database tests', ...API_CHECKS, 'lint', 'builds']);
    }),
    it('the API checks that its changed files do not start are named', async () => {
      const labels = ['openapi --check', 'swagger is current', 'chatgpt plugin package', 'MCP Registry entry', 'migrations and snapshot'];
      const named = (run) => labels.filter((label) => /^ +skip .*NOT RUN, CI has it: /.test(run.row(`api: ${label} (lockfile)`)));
      assert.deepEqual(named(await verify(lock({ versions: { pino: '1.1.0' } }))), labels);
      const touched = await verify({ 'apps/api/src/validators/account.ts': 'export {};\n', ...lock({ versions: { pino: '1.1.0' } }) });
      assert.deepEqual(named(touched), labels.slice(2));
      assert.match(touched.pnpm, /api: run openapi -- --check\napi: run swagger\n/);
    }),
    it('the stand-in pnpm and the command check refuse a missing script', () => {
      assert.throws(() => execFileSync('pnpm', ['run', 'typecheck'], { cwd: join(TEMPLATE, 'apps/web'), env: { ...process.env, PATH: `${BIN}${delimiter}${process.env.PATH}`, PNPM_LOG: join(TEMP, 'pnpm.log') }, stdio: 'pipe' }), /Missing script: typecheck/);
      for (const command of ['pnpm --filter @wondermoney/web tests', 'pnpm turbo run lint --filter=@wondermoney/react-email', 'pnpm turbo run types', 'pnpm nope', 'pnpm exec nope', 'node scripts/nope.mjs']) {
        assert.throws(() => assertCommands(`  skip  [1] x  NOT RUN, CI has it: ${command}`), undefined, command);
      }
    }),
    it('a change of a root tool names what the root tools drive', async () => {
      const run = await verify(lock({ tarballs: { turbo: 'other' } }));
      partly(run, ['what the root tools drive']);
      assert.match(run.row('root tools (lockfile)'), /turbo tasks, knip, lint-staged and the husky hooks: pnpm turbo run/);
    }),
    it('a dependency change in a touched package names its lint and build', async () => {
      const manifest = MANIFESTS['apps/web'];
      const run = await verify({ 'apps/web/package.json': json({ ...manifest, dependencies: { ...manifest.dependencies, geist: '^1.1.0' } }), ...lock({ versions: { geist: '1.1.0' } }) });
      // Its tests ran: vitest runs all of them for a changed package.json.
      partly(run, ['lint', 'builds']);
      assert.match(run.row('lint (lockfile)'), /pnpm turbo run lint --filter=@wondermoney\/web$/);
    }),
    it('a touched package whose tests ran only in part names them', async () => {
      const run = await verify({ 'apps/mobile/package.json': json({ ...MANIFESTS['apps/mobile'], version: '2.0.0' }), ...lock({ versions: { expo: '1.1.0' } }) });
      partly(run, ['mobile tests', 'lint']);
    }),
    it('a plain All passed when every task of the affected package ran', async () => {
      const manifest = { ...MANIFESTS['apps/docs'], version: '2.0.0' };
      // next is web's too, so only docs may list it here.
      const only = (text) => text.replace(/( {2}apps\/docs:\n {4}dependencies:\n {6}'next':\n {8}specifier: \S+\n {8}version: )1\.0\.0/, '$11.1.0').replace("snapshots:\n\n", "snapshots:\n\n  'next@1.1.0': {}\n\n");
      const run = await verify({ 'apps/docs/package.json': json(manifest), 'pnpm-lock.yaml': only(lockfile()) });
      assert.match(run.output, /Lockfile: resolves differently for @wondermoney\/docs \(next\)\n/);
      assert.match(run.last, /^All passed, /, run.summary);
      for (const task of ['exec vitest related --run --passWithNoTests package.json', 'run type-check', 'run lint', 'run build']) assert.ok(run.pnpm.includes(`docs: ${task}\n`), task);
    }),
    it('another build tool of a library reaches the packages that import its dist/', async () => {
      const run = await verify(lock({ versions: { tsup: '1.1.0' } }));
      partly(run, ['api tests', 'mobile tests', ...API_CHECKS, 'lint', 'builds']);
      assert.match(run.row('api: tests (lockfile)'), /@wondermoney\/shared may build differently/);
      assert.match(run.pnpm, /: build:lib\n[^]*api: run type-check\n[^]*mobile: run type-check\n/);
    }),
    it('another linter of a library stays in the library', async () => {
      const run = await verify(lock({ versions: { eslint: '1.1.0' } }));
      partly(run, ['lint']);
      assert.match(run.row('lint (lockfile)'), /--filter=@wondermoney\/shared$/);
      assert.doesNotMatch(run.pnpm, /^(api|mobile):/m);
    }),
    it('install settings are named, alone or beside a dependency change', async () => {
      partly(await verify({ 'pnpm-workspace.yaml': 'packages:\n  - apps/*\n  - packages/*\nnodeLinker: isolated\n' }), ['the changed install settings']);
      partly(await verify(lock({ pnpm: '12.7.0', tarballs: { turbo: 'other' } })), ['what the root tools drive', 'the changed install settings']);
    }),
    it('an install that would change another checkout fails before it starts', async () => {
      for (const path of ['node_modules', 'apps/web/node_modules']) {
        const run = await verify(lock({ versions: { pino: '1.1.0' } }), {
          arrange: (root) => {
            const elsewhere = `${root}-elsewhere`;
            if (existsSync(join(root, path))) renameSync(join(root, path), elsewhere);
            else mkdirSync(elsewhere);
            symlinkSync(elsewhere, join(root, path));
          },
        });
        assert.equal(run.code, 1);
        assert.match(run.row('install'), new RegExp(`FAIL.*${path} belongs to another checkout`));
        assert.match(run.output, /Remove it, run `pnpm install` here, and run this again/);
        assert.equal(run.last, '1 failed, 0s');
        assert.equal(run.pnpm, '', 'pnpm installs by itself before any script, so none may run');
      }
    }),
    it('a checkout without its dependencies says to install them', async () => {
      const run = await verify(lock({ versions: { pino: '1.1.0' } }), { arrange: (root) => rmSync(join(root, 'node_modules'), { recursive: true }) });
      assert.equal(run.code, 2);
      assert.equal(run.output, 'Reading pnpm-lock.yaml needs the root dependencies. Run `pnpm install` in this checkout first.\n');
    }),
    it('--dry-run prints the same rows and runs nothing', async () => {
      const run = await verify(lock({ tarballs: { geist: 'other' } }), { args: ['--dry-run'] });
      assert.match(run.output, /\[1\] web: tests \(lockfile\) +\(apps\/web\) tests related to the 1 file importing geist/);
      assert.match(run.output, /\[3\] builds \(lockfile\) +skip: NOT RUN, CI has them: pnpm turbo run build --filter=@wondermoney\/web\n/);
      assert.equal(run.pnpm, '');
    }),
  ]);
});
