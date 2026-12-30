// Prints how many test files `vitest related <files>` would run in the current package, without
// running them: vitest's own CLI cannot list related tests. For scripts/verify-changed.mjs.
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const { createVitest } = await import(pathToFileURL(createRequire(join(process.cwd(), 'package.json')).resolve('vitest/node')).href);
const vitest = await createVitest('test', { related: process.argv.slice(2).map((file) => resolve(file)), run: true, watch: false });
try {
  const specifications = await vitest.getRelevantTestSpecifications();
  console.log(`related test files: ${new Set(specifications.map((spec) => spec.moduleId)).size}`);
} finally {
  await vitest.close();
}
