// Which workspace packages a change to pnpm-lock.yaml affects. scripts/verify-changed.mjs loads
// this only when the lockfile changed, and picks the packages' checks from the result.
//
// A package is affected when a dependency it lists, or anything below one, resolves differently:
// another version, tarball, patch, peer or set of dependencies. Overrides, the .pnpmfile.cjs hook
// and the pnpm-workspace.yaml settings that change resolution show up in the lockfile, so they
// are covered too. A workspace library passes its own production dependencies on to the packages
// that link it.
import { posix } from 'node:path';

import { parse } from 'yaml';

const GROUPS = ['dependencies', 'devDependencies', 'optionalDependencies'];

/** `react-dom@19.3.0(react@19.3.0)` without the peers it was resolved with. */
const withoutPeers = (key) => key.replace(/\(.*$/s, '');
/** The same with its own patch, which pnpm writes before the peers: `ms@2.1.3(patch_hash=…)(peer@1.0.0)`. */
const patched = (key) => /^[^(]*(?:\(patch_hash=[^)]*\))?/.exec(key)[0];

const parseYaml = (text) => parse(text, { maxAliasCount: -1 }) ?? {};
/** The YAML documents of a lockfile. A half-resolved merge is an error wherever its markers are. */
function documents(text) {
  const marker = text.split('\n').findIndex((line) => /^(<{7}|\|{7}|={7}|>{7})(\s|$)/.test(line));
  if (marker >= 0) throw new Error(`merge conflict markers at line ${marker + 1}`);
  return text.split(/^---$/m).filter((part) => part.trim()).map(parseYaml);
}

/**
 * The workspace's lockfile. pnpm writes the pinned package manager's own lockfile as a first YAML
 * document of the same file, so the workspace is always the last one.
 */
export function parseLockfile(text) {
  const lock = documents(text).at(-1) ?? {};
  return { importers: lock.importers ?? {}, packages: lock.packages ?? {}, snapshots: lock.snapshots ?? {} };
}

// pnpm-workspace.yaml settings whose whole effect is what the lockfile resolves to.
const RESOLUTION_SETTINGS = ['catalog', 'catalogs', 'minimumReleaseAge', 'minimumReleaseAgeExclude', 'overrides', 'packageExtensions', 'packages', 'patchedDependencies'];

/**
 * What else decides how packages are installed: the pnpm version, the lockfile's settings and the
 * rest of pnpm-workspace.yaml (the linker, the allowed build scripts). To compare with ===.
 */
export function installSettings(lockfileText, workspaceText) {
  const docs = documents(lockfileText);
  const settings = Object.entries(parseYaml(workspaceText)).filter(([name]) => !RESOLUTION_SETTINGS.includes(name));
  return JSON.stringify([docs.slice(0, -1), docs.at(-1)?.settings, settings.sort(([a], [b]) => a.localeCompare(b))]);
}

/** The key of what `name: version` resolves to: a package snapshot, or `link:<workspace dir>`. */
function resolve(lock, name, version, from) {
  if (version.startsWith('link:')) return `link:${posix.join(from, version.slice('link:'.length))}`;
  // An alias (`npm:other@1.0.0`) and a tarball are recorded under their own key, not the name's.
  const key = `${name}@${version}`;
  return !(key in lock.snapshots) && version in lock.snapshots ? version : key;
}

const edges = (lock, node, groups, from) =>
  groups.flatMap((group) => Object.entries(node?.[group] ?? {}).map(([name, dep]) => resolve(lock, name, dep.version ?? dep, from)));

/** What a resolved key depends on. A linked workspace library brings no devDependencies. */
function dependenciesOf(lock, key) {
  if (!key.startsWith('link:')) return edges(lock, lock.snapshots[key], ['dependencies', 'optionalDependencies'], '.');
  const dir = key.slice('link:'.length);
  return edges(lock, lock.importers[dir], ['dependencies', 'optionalDependencies'], dir);
}

const tarball = (lock, key) => JSON.stringify(lock.packages[withoutPeers(key)]?.resolution);

/** Whether a key's own entry, not what lies below it, reads the same in both lockfiles. */
function sameEntry(before, after, key) {
  if (key.startsWith('link:')) return dependenciesOf(before, key).sort().join('\n') === dependenciesOf(after, key).sort().join('\n');
  return (
    key in before.snapshots === key in after.snapshots &&
    tarball(before, key) === tarball(after, key) &&
    dependenciesOf(before, key).sort().join('\n') === dependenciesOf(after, key).sort().join('\n')
  );
}

/**
 * The affected workspace packages, by directory (`.` is the root):
 *   direct      dependencies in its package.json that are another version or patch now, or came or went
 *   transitive  dependencies in its package.json with such a change only below them
 * A package removed from the workspace is left out.
 */
export function affectedPackages(before, after) {
  const same = new Map();
  const unchanged = (key) => {
    if (!same.has(key)) same.set(key, sameEntry(before, after, key));
    return same.get(key);
  };
  // With every entry below a key identical in both lockfiles, the whole tree below it is.
  const changedBelow = (root) => {
    const seen = new Set([root]);
    for (const key of seen) {
      if (!unchanged(key)) return true;
      for (const dep of dependenciesOf(after, key)) seen.add(dep);
    }
    return false;
  };
  const listed = (lock, dir) =>
    new Map(GROUPS.flatMap((group) => Object.entries(lock.importers[dir]?.[group] ?? {}).map(([name, dep]) => [name, resolve(lock, name, dep.version, dir)])));

  const affected = [];
  for (const dir of Object.keys(after.importers)) {
    const was = listed(before, dir);
    const now = listed(after, dir);
    const direct = [];
    const transitive = [];
    for (const name of [...new Set([...was.keys(), ...now.keys()])].sort()) {
      const [old, current] = [was.get(name), now.get(name)];
      if (!old || !current || patched(old) !== patched(current) || tarball(before, old) !== tarball(after, current)) direct.push(name);
      else if (old !== current || changedBelow(current)) transitive.push(name);
    }
    if (direct.length > 0 || transitive.length > 0) affected.push({ dir, direct, transitive });
  }
  return affected;
}

/**
 * A test for source text that loads one of these packages or a path inside one: import, export
 * from, require, import() and the vi/jest module functions. Null when there is nothing to find.
 */
export function importPattern(names) {
  if (names.length === 0) return null;
  const any = names.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const loads = String.raw`\bfrom|\bimport|\bimport\s*\(|\brequire(?:\.\w+)?\s*\(|\b(?:vi|jest)\s*\.\s*\w+\s*(?:<[^;]*?>)?\s*\(`;
  return new RegExp(String.raw`(?:${loads})\s*(?:/\*[^]*?\*/\s*)?(['"\x60])(?:${any})(?:/[^'"\x60\n]*)?\1`);
}

/**
 * The tests an affected package gets:
 *   suite    all of them, for a package whose whole suite takes seconds
 *   related  those that reach a file importing a directly changed dependency
 *   none     only something below its dependencies changed, or no file imports what did
 */
export function testScope({ direct }, { quick, importers }) {
  if (quick) return 'suite';
  return direct.length > 0 && importers.length > 0 ? 'related' : 'none';
}
