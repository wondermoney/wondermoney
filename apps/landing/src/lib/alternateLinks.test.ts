import { describe, expect, it } from "vitest"
import { SUPPORTED_LANGS } from "./i18nLocale"
import { buildAlternateLinks, buildAlternateLinksForPath } from "./routes"

describe("alternate links", () => {
	it("lists every locale, then English for any other language", () => {
		const links = buildAlternateLinksForPath((lang) => `/${lang}`)

		expect(links.map((link) => link.hrefLang)).toEqual([...SUPPORTED_LANGS, "x-default"])
		expect(links.at(-1)).toEqual({ hrefLang: "x-default", href: "https://wonder.money/en" })
	})

	it("uses the English slug of a page with localized slugs", () => {
		const links = buildAlternateLinks("toolSavingsGoal")
		const english = links.find((link) => link.hrefLang === "en")

		expect(english?.href).toContain("/en/tools/")
		expect(links.at(-1)).toEqual({ hrefLang: "x-default", href: english?.href })
	})
})
