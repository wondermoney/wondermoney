export const OUT_DIR: string;
export const VERCEL_STATIC_DIR: string;

export function sitemapPaths(outDir: string): Set<string>;
export function markdownAlternateOf(html: string): string | undefined;
export function buildMarkdownCopies(options?: { outDir?: string; mirrorDir?: string }): {
  copies: number;
  bytes: number;
  llmsFull: Array<{ file: string; pages: number; bytes: number }>;
  failures: string[];
  ms: number;
  mirrored: boolean;
};
