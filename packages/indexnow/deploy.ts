// Tells search engines, through IndexNow, which URLs a production deploy added, changed or removed.
// The deploy jobs of docs-image.yml and landing-image.yml run it around the deployment:
//
//   node packages/indexnow/deploy.ts save   <sitemap url> <file>   before: keeps the live sitemap
//   node packages/indexnow/deploy.ts submit <sitemap url> <file>   after: compares and submits
//
// `submit` runs once the new version is live, so engines that come at once find the new pages. The
// key is the one the site serves at INDEXNOW_KEY_PATH, which is public by design, so the job needs
// no secret. Neither command fails the deploy: a problem logs a warning and submits nothing.
// `--dry-run` lists the URLs and posts nothing.
//
// Plain Node runs this file directly, with no install: it imports only ./index.ts and Node.
import { readFile, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { INDEXNOW_KEY_PATH, TIMEOUT_MS, fetchLiveSitemap, runIndexNow, type IndexNowResult, type Log } from "./index.ts";

export const USER_AGENT = "WonderMoneyDeploy/1.0 (+https://wonder.money)";

export interface DeployStepOptions {
  sitemapUrl: string;
  /** Where the sitemap from before the deploy is kept. */
  file: string;
  fetchImpl?: typeof fetch;
  dryRun?: boolean;
  log?: Log;
}

/** Before the deploy: writes the live sitemap to `file`, or leaves no file when it cannot be read. */
export async function saveSitemap({ sitemapUrl, file, fetchImpl = fetch, log = console }: DeployStepOptions): Promise<boolean> {
  try {
    await rm(file, { force: true });
    const entries = await fetchLiveSitemap(fetchImpl, sitemapUrl, USER_AGENT);
    await writeFile(file, JSON.stringify([...entries]));
    log.log(`IndexNow: kept the live sitemap (${entries.size} URLs).`);
    return true;
  } catch (error) {
    log.warn(`IndexNow: ${error instanceof Error ? error.message : String(error)}; this deploy will submit nothing.`);
    return false;
  }
}

/** After the deploy: submits what differs between `file` and the sitemap now live. Never throws. */
export async function submitDeployed({ sitemapUrl, file, fetchImpl = fetch, dryRun = false, log = console }: DeployStepOptions): Promise<IndexNowResult> {
  const site = new URL(sitemapUrl).origin;
  const key = await fetchImpl(`${site}${INDEXNOW_KEY_PATH}`, {
    headers: { "user-agent": USER_AGENT },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
    .then((response) => (response.ok ? response.text() : undefined))
    .catch(() => undefined);
  return runIndexNow({
    site,
    sitemapUrl,
    readBuiltSitemap: () => fetchLiveSitemap(fetchImpl, sitemapUrl, USER_AGENT),
    readPreviousSitemap: async () => {
      // JSON has no undefined: a URL without a lastmod comes back as null.
      const entries = JSON.parse(await readFile(file, "utf8")) as Array<[string, string | null]>;
      return new Map(entries.map(([loc, lastmod]) => [loc, lastmod ?? undefined]));
    },
    userAgent: USER_AGENT,
    env: { INDEXNOW_SUBMIT: "1", INDEXNOW_KEY: key },
    fetchImpl,
    dryRun,
    log,
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, sitemapUrl, file] = process.argv.slice(2).filter((argument) => argument !== "--dry-run");
  if ((command !== "save" && command !== "submit") || !sitemapUrl || !file) {
    console.error("usage: node packages/indexnow/deploy.ts save|submit <sitemap url> <file> [--dry-run]");
    process.exitCode = 2;
  } else if (command === "save") {
    await saveSitemap({ sitemapUrl, file });
  } else {
    await submitDeployed({ sitemapUrl, file, dryRun: process.argv.includes("--dry-run") });
  }
}
