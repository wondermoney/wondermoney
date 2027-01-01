// @vitest-environment jsdom
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { cleanup, render, screen } from "@testing-library/react"
import { createElement } from "react"
import { afterEach, describe, expect, it } from "vitest"
import CTABanner from "@/components/shared/CTABanner"
import { appSignupUrl, isAppSignupUrl } from "./appLinks"
import { createConsentDecision, writeConsentDecision } from "./consent"
import { SUPPORTED_LANGS } from "./i18nLocale"
import { LANDING_SOURCE_PARAM, installLandingSourceLinks, topLevelLandingSource } from "./landingSource"
import { TOOL_ROUTE_IDS } from "./routes"

const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8")

const page = read("../components/pages/ToolDetailPage.astro")
// The per-tool closing cards: `nextStepCtaByRouteId` up to the end of its object literal.
const endCards = page.slice(page.indexOf("const nextStepCtaByRouteId"), page.indexOf("\n};\n"))
// One entry per card: its route id and the expression its `ctaHref` is, when it has one.
const cards = [...endCards.matchAll(/(tool\w+): \{([^}]*)\}/g)].map(([, routeId, body]) => ({
	routeId,
	ctaHref: body.match(/ctaHref: ([^,\n]+)/)?.[1]?.trim(),
}))

// The FIRE calculator is a top-level page (`/{locale}/fire-calculator`) with the same closing card.
const firePage = read("../components/landing/FireCalculatorPage.astro")
const fireEndCard = firePage.slice(firePage.indexOf("<CTABanner"), firePage.indexOf("/>", firePage.indexOf("<CTABanner")))
const topLevelPage = read("../components/pages/TopLevelPage.astro")

describe("tool page end cards", () => {
	it("never send a visitor to a feature page: the card's action is signup unless it names an app or tool page", () => {
		expect(endCards.length).toBeGreaterThan(1000)
		expect(endCards).not.toMatch(/toLocalizedPath\("feature/)
	})

	it("send the dividend income and electricity tools' visitors to signup, keeping their copy", () => {
		for (const routeId of ["toolDividendIncome", "toolElectricityTariffComparison", "toolElectricityIndex"]) {
			const card = endCards.match(new RegExp(`${routeId}: \\{[^}]*\\}`))?.[0]
			expect(card, routeId).toBeDefined()
			expect(card, routeId).toContain("nextStepCta")
			// No `ctaHref`: CTABanner then links the app's signup (`appSignupUrl`), which the layout attributes.
			expect(card, routeId).not.toContain("ctaHref")
		}
	})

	it("never link a signed-in-only app route: a card links the app's signup or another tool page", () => {
		expect(cards.length).toBeGreaterThan(50)
		for (const { routeId, ctaHref } of cards) {
			expect(TOOL_ROUTE_IDS, routeId).toContain(routeId)
			if (ctaHref === undefined) continue
			expect(ctaHref, routeId).toMatch(/^(appSignupUrl\(locale\)|toLocalizedPath\("tool\w+", locale\))$/)
		}
		// No app link but signup anywhere in the cards: `/portfolio`, `/budgets` and `/goals` send a
		// signed-out visitor to the app's login, with no attribution.
		expect(endCards).not.toMatch(/\bapp(?!Signup)\w*Url\(/)
		expect(endCards).not.toContain("app.wonder.money")
		expect(fireEndCard).toContain("<CTABanner")
		expect(fireEndCard).not.toContain("ctaHref")
	})

	it("send the investment, treasury bonds and household money tools to signup instead of the app or the budget tool", () => {
		for (const routeId of [
			"toolInvestmentReturn",
			"toolTreasuryBonds",
			"toolRentUpdate",
			"toolChildcare",
			"toolParentalLeave",
			"toolPorta65",
			"toolFamilyAllowance",
		]) {
			const card = cards.find((entry) => entry.routeId === routeId)
			expect(card, routeId).toBeDefined()
			expect(card?.ctaHref, routeId).toBeUndefined()
		}
	})
})

describe("tool page end cards' signup links", () => {
	afterEach(() => {
		cleanup()
		window.localStorage.clear()
		delete document.body.dataset.landingSource
	})

	it("are marked with the page's route id: every tool page, and the FIRE calculator", () => {
		expect(page).toMatch(/<ContentLayout[^>]*\blandingSource=\{routeId\}/)
		expect(topLevelPage).toMatch(/<Layout[^>]*\blandingSource=\{topLevelLandingSource\(routeId\)\}/)
		expect(topLevelLandingSource("pageFireCalculator")).toBe("pageFireCalculator")
		for (const routeId of ["pageAbout", "pageBudgetApp", "pageHowToCalculateNetWorth", "pageGuidedStart"]) {
			expect(topLevelLandingSource(routeId), routeId).toBeUndefined()
		}
	})

	it("carry landing_source when followed, in every language", () => {
		writeConsentDecision(window.localStorage, createConsentDecision({ analytics: true, ads: false }))
		installLandingSourceLinks(document)
		// A followed link would navigate the test's window away.
		document.addEventListener("click", (event) => event.preventDefault())

		for (const source of ["toolTreasuryBonds", "toolRentUpdate", "pageFireCalculator"]) {
			document.body.dataset.landingSource = source
			for (const locale of SUPPORTED_LANGS) {
				// A card with no `ctaHref`, as every end card above is or links another tool page.
				render(createElement(CTABanner, { locale, variant: "card", headline: "Next", ctaText: "Start" }))
				const link = screen.getByRole<HTMLAnchorElement>("link", { name: "Start" })
				expect(link.getAttribute("href"), locale).toBe(appSignupUrl(locale))
				expect(isAppSignupUrl(new URL(link.href)), locale).toBe(true)

				link.click()
				expect(new URL(link.href).searchParams.get(LANDING_SOURCE_PARAM), `${source} ${locale}`).toBe(source)
				cleanup()
			}
		}
	})
})
