/**
 * Where the Markdown copies of the pages live (`pageMarkdown.ts` writes them after the build), apart
 * from the converter so a page's `<head>` and llms.txt can name a copy without loading a parser.
 */
export const MARKDOWN_SITE_URL = "https://wonder.money"

/** The Markdown copy of the page at `path`: `/en` → `/en.md`, `/en/features/budgeting` → `/en/features/budgeting.md`. */
export function markdownPath(path: string): string {
	if (!/^\/[^/]/u.test(path) || path.endsWith("/")) throw new Error(`no Markdown copy for the path ${path}`)
	return `${path}.md`
}

/** The page a Markdown copy is of: `/en/features/budgeting.md` → `/en/features/budgeting`. */
export function pagePathOfMarkdown(path: string): string {
	return path.replace(/\.md$/u, "")
}

/** `/llms-full.txt` for the site-wide file (English), `/{locale}/llms-full.txt` beside each locale's llms.txt. */
export function llmsFullTxtPath(locale?: string): string {
	return locale ? `/${locale}/llms-full.txt` : "/llms-full.txt"
}
