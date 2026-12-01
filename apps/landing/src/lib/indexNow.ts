// IndexNow (https://www.indexnow.org/documentation): the site's key and where the site serves it.
// The key comes from the INDEXNOW_KEY environment variable (Vercel, the landing project), never
// from code. src/pages/indexnow-key.txt.ts serves it and scripts/indexnow-submit.mjs submits the
// changed URLs with it after a production build. Setup: docs/ai-referral-measurement.md.
// No `@/` imports: the submit script imports this file with plain Node.

/** The key file's path. At the root, so it covers every URL on the host. */
export const INDEXNOW_KEY_PATH = "/indexnow-key.txt"

/** The protocol's key format: 8 to 128 letters, digits or dashes. */
export function isIndexNowKey(key: string | undefined): key is string {
	return typeof key === "string" && /^[A-Za-z0-9-]{8,128}$/.test(key)
}

/** The configured key, or undefined when it is missing or malformed. */
export function indexNowKey(env: Record<string, string | undefined>): string | undefined {
	const key = env.INDEXNOW_KEY?.trim()
	return isIndexNowKey(key) ? key : undefined
}
