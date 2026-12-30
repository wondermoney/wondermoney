import { describe, expect, it } from "vitest"
import { resolveRootLocale } from "./i18nLocale"

describe("resolveRootLocale", () => {
	it("falls back to English when the header is absent, empty or unsupported", () => {
		expect(resolveRootLocale(undefined)).toBe("en")
		expect(resolveRootLocale(null)).toBe("en")
		expect(resolveRootLocale("")).toBe("en")
		expect(resolveRootLocale("nl-NL,nl;q=0.9,ja;q=0.8")).toBe("en")
		expect(resolveRootLocale("*")).toBe("en")
	})

	it("matches supported primary subtags regardless of region or case", () => {
		expect(resolveRootLocale("de-CH,de;q=0.9,en;q=0.8")).toBe("de")
		expect(resolveRootLocale("FR-be, en;q=0.7")).toBe("fr")
		expect(resolveRootLocale("pt-PT,pt;q=0.9,en;q=0.8")).toBe("pt")
		expect(resolveRootLocale("es-MX")).toBe("es")
		expect(resolveRootLocale("it-IT")).toBe("it")
		expect(resolveRootLocale("en-GB,en;q=0.9")).toBe("en")
	})

	it("respects q-value ordering and preserves input order on ties", () => {
		expect(resolveRootLocale("nl-NL;q=1, fr-FR;q=0.6, de-DE;q=0.9")).toBe("de")
		expect(resolveRootLocale("en-US;q=0.5, pt-PT;q=0.8")).toBe("pt")
		expect(resolveRootLocale("fr;q=0.8, de;q=0.8")).toBe("fr")
	})

	it("ignores languages explicitly excluded with q=0 or invalid q-values", () => {
		expect(resolveRootLocale("pt-PT;q=0, de;q=0.5")).toBe("de")
		expect(resolveRootLocale("pt-PT;q=0")).toBe("en")
		expect(resolveRootLocale("de;q=invalid, fr;q=0.4")).toBe("fr")
		expect(resolveRootLocale("de;q=1.5, it;q=0.3")).toBe("it")
	})
})
