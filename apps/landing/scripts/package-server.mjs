// Trace the runtime built from the hoisted workspace, keeping its actual module
// resolution rather than switching the compiled server to an isolated install.
import assert from "node:assert/strict";
import { copyFile, lstat, mkdir, readdir, readlink, symlink } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { nodeFileTrace } from "@vercel/nft";

const base = fileURLToPath(new URL("../../../", import.meta.url));
const project = fileURLToPath(new URL("../", import.meta.url));
const entry = fileURLToPath(new URL("../dist/server/entry.mjs", import.meta.url));
assert(process.argv[2], "Provide an empty output directory");
const output = path.resolve(process.argv[2]);
await mkdir(output, { recursive: true });
assert.equal((await readdir(output)).length, 0, "Output directory must be empty");
const { fileList, warnings } = await nodeFileTrace([entry], { base, processCwd: project });
const links = [];
for (const file of fileList) {
  assert(!file.startsWith("../") && !path.isAbsolute(file), "Trace escaped the workspace");
  const source = path.join(base, file);
  const target = path.join(output, file);
  await mkdir(path.dirname(target), { recursive: true });
  const info = await lstat(source);
  if (info.isSymbolicLink()) {
    links.push({ source, target });
  } else if (info.isDirectory()) {
    await mkdir(target, { recursive: true });
  } else {
    await copyFile(source, target);
  }
}
for (const { source, target } of links) {
  const original = await readlink(source);
  const resolved = path.resolve(path.dirname(source), original);
  const relative = path.relative(base, resolved);
  assert(!relative.startsWith("../"), "Symlink escaped the workspace");
  const relocated = path.relative(path.dirname(target), path.join(output, relative));
  try {
    await symlink(relocated, target);
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
}
for (const warning of warnings) console.warn("Runtime trace:", warning.message);
console.log("Packaged " + fileList.size + " traced runtime files.");
