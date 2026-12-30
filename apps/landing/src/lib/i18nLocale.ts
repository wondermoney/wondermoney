export const SUPPORTED_LANGS = ["pt", "en", "es", "fr", "de", "it"] as const

export type Lang = (typeof SUPPORTED_LANGS)[number]

export const DEFAULT_LOCALE: Lang = "pt"

/** Fallback when `/` receives no matching `Accept-Language` preference. */
export const ROOT_FALLBACK_LOCALE: Lang = "en"

const SUPPORTED_LANG_SET: ReadonlySet<string> = new Set(SUPPORTED_LANGS)

/**
 * Picks the highest-priority supported locale from an HTTP `Accept-Language` header,
 * falling back to `ROOT_FALLBACK_LOCALE` (`"en"`) when the header is missing or lists
 * no supported language with `q > 0`.
 */
export function resolveRootLocale(acceptLanguage: string | null | undefined): Lang {
	if (!acceptLanguage) return ROOT_FALLBACK_LOCALE

	const candidates: Array<{ lang: Lang; q: number; order: number }> = []
	const parts = acceptLanguage.split(",")

	for (let order = 0; order < parts.length; order += 1) {
		const raw = parts[order]?.trim()
		if (!raw) continue

		const [tagPart, ...params] = raw.split(";")
		const primary = tagPart?.trim().toLowerCase().split("-")[0]
		if (!primary || !SUPPORTED_LANG_SET.has(primary)) continue

		let q = 1
		let valid = true
		for (const param of params) {
			const [key, value] = param.split("=").map((s) => s.trim().toLowerCase())
			if (key !== "q") continue
			const parsed = Number(value)
			if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) {
				valid = false
				break
			}
			q = parsed
		}

		if (valid && q > 0) {
			candidates.push({ lang: primary as Lang, q, order })
		}
	}

	if (candidates.length === 0) return ROOT_FALLBACK_LOCALE

	candidates.sort((a, b) => b.q - a.q || a.order - b.order)
	return candidates[0].lang
}

export function toLang(input?: string): Lang {
	const normalized = (input ?? DEFAULT_LOCALE).toLowerCase()

	if (normalized.startsWith("en")) return "en"
	if (normalized.startsWith("es")) return "es"
	if (normalized.startsWith("fr")) return "fr"
	if (normalized.startsWith("de")) return "de"
	if (normalized.startsWith("it")) return "it"

	return DEFAULT_LOCALE
}

export function buildLocaleStaticPaths() {
	return SUPPORTED_LANGS.map((locale) => ({ params: { locale } }))
}

export function getPathLocale(pathname: string): Lang | undefined {
	const firstSegment = pathname.split("/").filter(Boolean)[0]

	if (!firstSegment) {
		return undefined
	}

	const locale = toLang(firstSegment)

	return firstSegment.toLowerCase() === locale ? locale : undefined
}

export function getLocalizedPathname(pathname: string, locale: Lang): string {
	const normalizedPathname = pathname.split(/[?#]/)[0] || "/"
	const segments = normalizedPathname.split("/").filter(Boolean)
	const hasPrefix = getPathLocale(normalizedPathname)
	const localizedSegments = hasPrefix ? segments.slice(1) : segments

	if (localizedSegments.length === 0) {
		return `/${locale}`
	}

	return `/${locale}/${localizedSegments.join("/")}`
}
