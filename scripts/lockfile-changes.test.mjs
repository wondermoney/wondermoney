import assert from 'node:assert/strict';
import test from 'node:test';

import { affectedPackages, importPattern, installSettings, parseLockfile, testScope } from './lockfile-changes.mjs';

// The pinned package manager's own lockfile comes first in the file, as pnpm 11 and later write it.
const PNPM = `---
lockfileVersion: '9.0'

importers:

  .:
    packageManagerDependencies:
      pnpm:
        specifier: 12.6.0
        version: 12.6.0

packages:

  pnpm@12.6.0:
    resolution: {integrity: sha512-pnpm}

snapshots:

  pnpm@12.6.0: {}

`;

const WORKSPACE = `---
lockfileVersion: '9.0'

overrides:
  qs: ^6.16.0

importers:

  .:
    devDependencies:
      yaml:
        specifier: 2.9.1
        version: 2.9.1

  apps/api:
    dependencies:
      '@example/shared':
        specifier: workspace:*
        version: link:../../packages/shared
      express:
        specifier: ^5.0.0
        version: 5.1.0(debug@4.4.3)
    devDependencies:
      vitest:
        specifier: ^5.0.0
        version: 5.1.2

  apps/web:
    dependencies:
      '@example/shared':
        specifier: workspace:*
        version: link:../../packages/shared
      react:
        specifier: 19.3.0
        version: 19.3.0
      react-dom:
        specifier: 19.3.0
        version: 19.3.0(react@19.3.0)
      width-cjs:
        specifier: npm:string-width@^4.2.3
        version: string-width@4.2.3

  packages/shared:
    dependencies:
      papaparse:
        specifier: ^5.5.0
        version: 5.5.3
    devDependencies:
      tsup:
        specifier: ^8.0.0
        version: 8.5.0

packages:

  debug@4.4.3:
    resolution: {integrity: sha512-debug}

  esbuild@0.27.0:
    resolution: {integrity: sha512-esbuild}

  express@5.1.0:
    resolution: {integrity: sha512-express}
    peerDependencies:
      debug: '*'

  papaparse@5.5.3:
    resolution: {integrity: sha512-papaparse}

  qs@6.16.0:
    resolution: {integrity: sha512-qs}

  react-dom@19.3.0:
    resolution: {integrity: sha512-react-dom}
    peerDependencies:
      react: ^19.3.0

  react@19.3.0:
    resolution: {integrity: sha512-react}

  string-width@4.2.3:
    resolution: {integrity: sha512-string-width}

  tsup@8.5.0:
    resolution: {integrity: sha512-tsup}

  vitest@5.1.2:
    resolution: {integrity: sha512-vitest}

  yaml@2.9.1:
    resolution: {integrity: sha512-yaml}

snapshots:

  debug@4.4.3: {}

  esbuild@0.27.0: {}

  express@5.1.0(debug@4.4.3):
    dependencies:
      debug: 4.4.3
      qs: 6.16.0

  papaparse@5.5.3: {}

  qs@6.16.0: {}

  react-dom@19.3.0(react@19.3.0):
    dependencies:
      react: 19.3.0

  react@19.3.0: {}

  string-width@4.2.3: {}

  tsup@8.5.0:
    dependencies:
      esbuild: 0.27.0

  vitest@5.1.2:
    dependencies:
      express: 5.1.0(debug@4.4.3)

  yaml@2.9.1: {}
`;

/** What the packages resolve to after replacing every `from` with `to`. */
function change(...replacements) {
  let after = PNPM + WORKSPACE;
  for (const [from, to] of replacements) {
    assert.ok(after.includes(from), `the fixture has no ${from}`);
    after = after.replaceAll(from, to);
  }
  return affectedPackages(parseLockfile(PNPM + WORKSPACE), parseLockfile(after));
}

test('an unchanged lockfile, or one with only another pnpm, affects nothing', () => {
  assert.deepEqual(change(), []);
  assert.deepEqual(change(['12.6.0', '12.7.0'], ['sha512-pnpm', 'sha512-pnpm-new']), []);
});

test('the first document is not needed', () => {
  assert.deepEqual(affectedPackages(parseLockfile(WORKSPACE.replace('---\n', '')), parseLockfile(PNPM + WORKSPACE)), []);
});

test('a change below a dependency affects only the packages that reach it', () => {
  assert.deepEqual(change(['qs@6.16.0', 'qs@6.17.0'], ['qs: 6.16.0', 'qs: 6.17.0']), [
    { dir: 'apps/api', direct: [], transitive: ['express', 'vitest'] },
  ]);
});

test('a new version of a listed dependency is direct', () => {
  assert.deepEqual(change(['vitest@5.1.2', 'vitest@5.1.3'], ['version: 5.1.2', 'version: 5.1.3']), [
    { dir: 'apps/api', direct: ['vitest'], transitive: [] },
  ]);
});

test('a dependency resolved with another peer is transitive, the peer itself direct', () => {
  assert.deepEqual(change(['react@19.3.0', 'react@19.3.1'], ['react: 19.3.0', 'react: 19.3.1'], ['        version: 19.3.0\n', '        version: 19.3.1\n']), [
    { dir: 'apps/web', direct: ['react'], transitive: ['react-dom'] },
  ]);
});

test('a library passes on its production dependencies, not its devDependencies', () => {
  assert.deepEqual(change(['papaparse@5.5.3', 'papaparse@5.5.4'], ['version: 5.5.3', 'version: 5.5.4']), [
    { dir: 'apps/api', direct: [], transitive: ['@example/shared'] },
    { dir: 'apps/web', direct: [], transitive: ['@example/shared'] },
    { dir: 'packages/shared', direct: ['papaparse'], transitive: [] },
  ]);
  assert.deepEqual(change(['esbuild@0.27.0', 'esbuild@0.27.1'], ['esbuild: 0.27.0', 'esbuild: 0.27.1']), [
    { dir: 'packages/shared', direct: [], transitive: ['tsup'] },
  ]);
});

test('the same version from another tarball counts', () => {
  assert.deepEqual(change(['sha512-papaparse', 'sha512-other']).find(({ dir }) => dir === 'packages/shared'), { dir: 'packages/shared', direct: ['papaparse'], transitive: [] });
  assert.deepEqual(change(['sha512-qs', 'sha512-other']), [{ dir: 'apps/api', direct: [], transitive: ['express', 'vitest'] }]);
});

test('a patch added to, changed on or removed from a listed dependency is direct', () => {
  const patch = (hash) => [['papaparse@5.5.3: {}', `papaparse@5.5.3(patch_hash=${hash}): {}`], ['version: 5.5.3', `version: 5.5.3(patch_hash=${hash})`]];
  const plain = parseLockfile(WORKSPACE);
  const [one, two] = ['aa', 'bb'].map((hash) => parseLockfile(patch(hash).reduce((text, [from, to]) => text.replace(from, to), WORKSPACE)));
  for (const [before, after] of [[plain, one], [one, two], [one, plain]]) {
    assert.deepEqual(affectedPackages(before, after).find(({ dir }) => dir === 'packages/shared'), { dir: 'packages/shared', direct: ['papaparse'], transitive: [] });
  }
});

test('conflict markers are an error in either document', () => {
  const conflict = (text) => text.replace('importers:', '<<<<<<< ours\nimporters:\n=======\nimporters:\n>>>>>>> theirs');
  assert.throws(() => parseLockfile(conflict(PNPM) + WORKSPACE), /merge conflict markers at line 4/);
  assert.throws(() => parseLockfile(PNPM + conflict(WORKSPACE)), /merge conflict markers/);
});

test('installSettings covers pnpm, the linker and build scripts, not what the lockfile resolves', () => {
  const yaml = 'nodeLinker: hoisted\noverrides:\n  qs: 1\n';
  const now = installSettings(PNPM + WORKSPACE, yaml);
  assert.equal(installSettings(PNPM + WORKSPACE.replaceAll('5.5.3', '5.5.4'), `# note\n${yaml.replace('qs: 1', 'qs: 2')}`), now);
  assert.notEqual(installSettings(PNPM.replaceAll('12.6.0', '12.7.0') + WORKSPACE, yaml), now);
  assert.notEqual(installSettings(PNPM + WORKSPACE, yaml.replace('hoisted', 'isolated')), now);
});

test('an alias is followed to the package it names', () => {
  assert.deepEqual(change(['string-width@4.2.3', 'string-width@4.2.4']), [{ dir: 'apps/web', direct: ['width-cjs'], transitive: [] }]);
});

test('an added or removed dependency is direct, a new range alone is no change', () => {
  const entry = `      yaml:
        specifier: 2.9.1
        version: 2.9.1
`;
  assert.deepEqual(change([entry, `${entry}      knip:\n        specifier: 6.57.0\n        version: 6.57.0\n`]), [{ dir: '.', direct: ['knip'], transitive: [] }]);
  assert.deepEqual(change([entry, '      {}\n']), [{ dir: '.', direct: ['yaml'], transitive: [] }]);
  assert.deepEqual(change(['specifier: ^5.5.0', 'specifier: ^5.5.1']), []);
});

test('packages that depend on each other end the walk', () => {
  const cycle = ['  qs@6.16.0: {}', '  qs@6.16.0:\n    dependencies:\n      express: 5.1.0(debug@4.4.3)'];
  const lock = parseLockfile((PNPM + WORKSPACE).replace(...cycle));
  assert.deepEqual(affectedPackages(lock, lock), []);
});

test('without a lockfile before, every package with dependencies is affected', () => {
  assert.deepEqual(affectedPackages(parseLockfile(''), parseLockfile(WORKSPACE)).map(({ dir }) => dir), ['.', 'apps/api', 'apps/web', 'packages/shared']);
});

test('importPattern finds what loads a package', () => {
  const pattern = importPattern(['react', '@scope/lib']);
  for (const source of [
    "import React from 'react'",
    'import { a,\n  b } from "react/jsx-runtime"',
    "import 'react'",
    "export * from '@scope/lib'",
    "const lib = require('@scope/lib/sub')",
    "await import(/* webpackChunkName: 'x' */ '@scope/lib')",
    "type A = import('react').ReactNode",
    "vi.mock('react', () => ({}))",
    "vi.importActual<typeof import('x')>('@scope/lib')",
    "jest.requireActual('react')",
    "require.resolve('react')",
  ]) assert.match(source, pattern);
  for (const source of ["import x from 'react-dom'", "import x from './react'", "import x from '@scope/library'", "const label = 'react'", "import x from '@other/react'"]) assert.doesNotMatch(source, pattern);
  assert.equal(importPattern([]), null);
});

test('testScope runs a quick suite whole and otherwise only what a direct change reaches', () => {
  const direct = { direct: ['react'], transitive: [] };
  const below = { direct: [], transitive: ['react-dom'] };
  assert.equal(testScope(below, { quick: true, importers: [] }), 'suite');
  assert.equal(testScope(direct, { quick: false, importers: ['a.ts'] }), 'related');
  assert.equal(testScope(direct, { quick: false, importers: [] }), 'none');
  assert.equal(testScope(below, { quick: false, importers: [] }), 'none');
});
