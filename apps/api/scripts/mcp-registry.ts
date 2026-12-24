/**
 * Check the MCP Registry entry (`server.json` at the repository root) before
 * `.github/workflows/mcp-registry-publish.yml` publishes it from develop (docs/mcp-directories.md).
 *
 *   pnpm --filter @wondermoney/api mcp-registry:check
 *   pnpm --filter @wondermoney/api mcp-registry:check -- path/to/server.json   (another copy)
 *
 * - `server.json` against the registry's schema, vendored as
 *   `integrations/mcp-registry/server.schema.json`. When the registry publishes a new schema,
 *   refresh that file from the new `$schema` URL and move `server.json`'s `$schema` with it.
 * - The name is in the `money.wonder` namespace, the one the wonder.money domain proof
 *   (`apps/landing/src/pages/.well-known/mcp-registry-auth.ts`) lets us publish under.
 * - `version` is the release the Render Blueprint (`render.yaml`) pins. The release's follow-up
 *   pull request moves both (CONTRIBUTING.md, "Release notes", step 7), and `render:check` holds
 *   that pin to a published release, so `server.json` names the latest release once that pull
 *   request merges. The registry refuses to publish a version twice.
 * - One remote, the hosted MCP endpoint over Streamable HTTP: the same URL the ChatGPT plugin
 *   package names (`integrations/chatgpt-plugin/mcp.json`).
 */
import { readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import Ajv from 'ajv/dist/ajv.js';
import { parse } from 'yaml';

type Json = Record<string, unknown>;

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..', '..', '..');
const serverJsonPath = process.argv.slice(2).find((arg) => arg !== '--') ?? join(repoRoot, 'server.json');

const NAMESPACE = 'money.wonder/';
const RELEASE_VERSION = /^\d+\.\d+\.\d+$/u;

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const readJson = (path: string): Json => JSON.parse(readFileSync(path, 'utf8')) as Json;

const problems: string[] = [];
const fail = (message: string) => problems.push(message);

const server = readJson(serverJsonPath);

// -- Schema ---------------------------------------------------------------------------------

const schema = readJson(join(repoRoot, 'integrations', 'mcp-registry', 'server.schema.json'));
// Formats are left to the https check below: ajv-formats is not a dependency of this package.
const validate = new Ajv({ allErrors: true, strict: false, validateFormats: false }).compile(schema);
if (!validate(server)) {
  for (const error of validate.errors ?? []) fail(`schema: ${error.instancePath || '/'} ${error.message ?? ''}`);
}
const repository = isObject(server['repository']) ? server['repository'] : {};
const icons = Array.isArray(server['icons']) ? server['icons'].filter(isObject) : [];
for (const [field, url] of [
  ['websiteUrl', server['websiteUrl']],
  ['repository.url', repository['url']],
  ...icons.map((icon, index) => [`icons[${index}].src`, icon['src']] as const),
] as const) {
  if (url === undefined) continue;
  if (!URL.canParse(String(url)) || new URL(String(url)).protocol !== 'https:') fail(`${field} ${String(url)} is not an https URL`);
}
if (server['$schema'] !== schema['$id']) {
  fail(`$schema is ${String(server['$schema'])}, but the vendored schema is ${String(schema['$id'])}: move both together`);
}

// -- Name -----------------------------------------------------------------------------------

const name = String(server['name']);
if (!name.startsWith(NAMESPACE)) fail(`name ${name} is outside ${NAMESPACE}, the namespace the wonder.money domain proof covers`);

// -- Version --------------------------------------------------------------------------------

/** The release the Render Blueprint pins: the tag of its WonderMoney images, one for all three. */
function renderPinnedRelease(): null | string {
  const blueprint = parse(readFileSync(join(repoRoot, 'render.yaml'), 'utf8')) as { services?: { image?: { url?: string } }[] };
  const tags = new Set(
    (blueprint.services ?? [])
      .map((service) => service.image?.url ?? '')
      .filter((url) => url.startsWith('ghcr.io/wondermoney/wondermoney-'))
      .map((url) => url.slice(url.lastIndexOf(':') + 1)),
  );
  return tags.size === 1 ? [...tags][0]! : null;
}

const version = String(server['version']);
const pinned = renderPinnedRelease();
if (!RELEASE_VERSION.test(version)) fail(`version "${version}" is not a release version such as 1.4.0`);
if (pinned === null) fail('render.yaml does not pin one release for its images (pnpm --filter @wondermoney/api render:check says why)');
else if (version !== pinned) {
  fail(`version is ${version}, but render.yaml pins ${pinned}: the release's follow-up pull request moves both (CONTRIBUTING.md, "Release notes", step 7)`);
}

// -- Remote ---------------------------------------------------------------------------------

const pluginMcp = readJson(join(repoRoot, 'integrations', 'chatgpt-plugin', 'mcp.json'));
const pluginServers = isObject(pluginMcp['mcpServers']) ? Object.values(pluginMcp['mcpServers']) : [];
const hostedUrl = pluginServers.map((entry) => (isObject(entry) ? entry['url'] : undefined)).find((url) => typeof url === 'string');
const remotes = Array.isArray(server['remotes']) ? server['remotes'].filter(isObject) : [];
if (remotes.length !== 1) fail(`remotes lists ${remotes.length} servers; list the one hosted MCP endpoint`);
for (const remote of remotes) {
  if (remote['type'] !== 'streamable-http') fail(`remote ${String(remote['url'])} is ${String(remote['type'])}; the server speaks streamable-http`);
  if (remote['url'] !== hostedUrl) fail(`remote ${String(remote['url'])} is not the MCP endpoint the ChatGPT plugin package names (${String(hostedUrl)})`);
}

// -- Report ---------------------------------------------------------------------------------

const where = serverJsonPath.startsWith(repoRoot) ? relative(repoRoot, serverJsonPath) : serverJsonPath;
if (problems.length > 0) {
  for (const problem of problems) console.error(process.env['GITHUB_ACTIONS'] ? `::error file=server.json::${problem}` : `error: ${problem}`);
  console.error(`MCP Registry entry (${where}): ${problems.length} problem${problems.length === 1 ? '' : 's'}`);
  process.exit(1);
}
console.log(`MCP Registry entry (${where}): OK, ${name} ${version}`);
