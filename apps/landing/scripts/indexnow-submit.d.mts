export const SITE: string;
export const ENDPOINT: string;
export const MAX_URLS_PER_REQUEST: number;
export const TIMEOUT_MS: number;
export const USER_AGENT: string;
export const OUT_DIR: string;

export type SitemapEntries = Map<string, string | undefined>;

export interface IndexNowResult {
  submitted: number;
  skipped?: string;
  statuses?: number[];
  urls?: string[];
}

export function shouldSubmit(env: Record<string, string | undefined>): boolean;
export function parseSitemapIndex(xml: string): string[];
export function parseUrlset(xml: string): SitemapEntries;
export function readBuiltSitemap(outDir?: string): Promise<SitemapEntries>;
export function fetchLiveSitemap(fetchImpl: typeof fetch, site?: string): Promise<SitemapEntries>;
export function changedUrls(
  built: SitemapEntries,
  live: SitemapEntries,
): { added: string[]; changed: string[]; removed: string[] };
export function submitUrls(
  fetchImpl: typeof fetch,
  options: { key: string; urls: readonly string[]; site?: string },
): Promise<number[]>;
export function runIndexNow(options?: {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  outDir?: string;
  site?: string;
  dryRun?: boolean;
  log?: Pick<Console, "log" | "warn">;
}): Promise<IndexNowResult>;
