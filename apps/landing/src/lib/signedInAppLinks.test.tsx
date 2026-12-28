// @vitest-environment jsdom
import { readdirSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { cleanup, render, screen } from "@testing-library/react"
import type { ComponentType } from "react"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import HouseholdBudgetCalculatorComp from "@/components/calculators/HouseholdBudgetCalculatorComp"
import PprComparisonComp from "@/components/calculators/PprComparisonComp"
import * as appLinks from "./appLinks"
import { createConsentDecision, writeConsentDecision } from "./consent"
import { SUPPORTED_LANGS, type Lang } from "./i18nLocale"
import { LANDING_SOURCE_PARAM, installLandingSourceLinks } from "./landingSource"
import type { ToolRouteId } from "./routes"
import { getTranslations } from "./translations"

vi.mock("@/lib/gtm", () => ({ pushGtmEvent: () => {}, getPageType: () => "tools/test" }))

/**
 * Who each link into the hosted app (`appLinks.ts`) is for. A signed-out visitor who follows a
 * signed-in route lands on the app's login, and the click carries no `landing_source`: only
 * `appSignupUrl` is attributed to the tool or list page it was followed on (`landingSource.ts`).
 * A new export that leads into the app has to be added here.
 */
const APP_LINKS: Record<string, { for: "signup" | "anyone" | "signedIn"; why: string }> = {
	appSignupUrl: { for: "signup", why: "The signup; the layout adds the page's landing source when it is followed." },
	appDemoUrl: { for: "anyone", why: "The read-only demo starts from the sign-in page with ?demo=1, signed out." },
	appFaqUrl: { for: "anyone", why: "The app's FAQ is a public page." },
	appCalculatorHandoffUrl: {
		for: "anyone",
		why: "A POST form target that sends the signup attribution beside its payload (ResultSaveCard.tsx).",
	},
	appPortfolioUrl: { for: "signedIn", why: "The app's portfolio." },
	APP_LOGIN_URL: { for: "signedIn", why: "Sign-in for a returning person." },
	WEB_APP_URL: { for: "signedIn", why: "The app's root, which opens the login when signed out." },
}

/**
 * Every source file (path from `src/`) that may use a signed-in link, and why it is for people who
 * already have an account. Anything else, a calculator or guide above all, links `appSignupUrl`.
 */
const SIGNED_IN_ALLOWED: Record<string, Record<string, string>> = {
	appPortfolioUrl: {
		"components/calculators/PortfolioSalesReview.tsx":
			"The import reads the tax-review file downloaded from the app's portfolio, which only an existing user has.",
	},
	APP_LOGIN_URL: {
		"components/shared/Header.tsx": "The header's sign-in, beside the signup button.",
		"components/shared/StickyMobileCta.tsx": "The sign-in beside the sticky signup button on phones.",
	},
	WEB_APP_URL: {
		"lib/llmsTxt.ts": "Names the web app in /llms.txt for AI assistants, not a link on a page.",
		"lib/structuredData.ts": "The SoftwareApplication's url in JSON-LD, not a link on a page.",
	},
}

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..")
const SOURCE_FILE = /\.(ts|tsx|js|mjs|astro|md|mdx)$/
const sources = (readdirSync(SRC, { recursive: true }) as string[])
	.map((path) => path.split("\\").join("/"))
	.filter((path) => SOURCE_FILE.test(path) && !/\.test\.tsx?$/.test(path) && path !== "lib/appLinks.ts")
	.map((path) => ({ path, text: readFileSync(join(SRC, path), "utf8") }))

const appOrigin = new URL(appLinks.WEB_APP_URL).origin
/** The app URL an export of `appLinks.ts` stands for, or undefined when it is not one. */
function appUrlOf(name: string, value: unknown): URL | undefined {
	const href = typeof value === "string" ? value : typeof value === "function" && /Url$/.test(name) ? value("en") : undefined
	if (typeof href !== "string") return undefined
	try {
		const url = new URL(href)
		return url.origin === appOrigin ? url : undefined
	} catch {
		return undefined
	}
}

describe("links into the app", () => {
	it("are each classified by who they are for", () => {
		const exported = Object.entries(appLinks)
			.filter(([name, value]) => appUrlOf(name, value))
			.map(([name]) => name)
		expect(exported.sort()).toEqual(Object.keys(APP_LINKS).sort())
		for (const [name, { for: audience }] of Object.entries(APP_LINKS)) {
			const url = appUrlOf(name, appLinks[name as keyof typeof appLinks])
			expect(url && appLinks.isAppSignupUrl(url), name).toBe(audience === "signup")
		}
	})

	it("to signed-in routes appear only where the allow list says why", () => {
		expect(sources.length).toBeGreaterThan(500)
		const signedIn = Object.entries(APP_LINKS).filter(([, { for: audience }]) => audience === "signedIn")
		expect(Object.keys(SIGNED_IN_ALLOWED).sort()).toEqual(signedIn.map(([name]) => name).sort())
		for (const [name] of signedIn) {
			const users = sources.filter(({ text }) => new RegExp(`\\b${name}\\b`).test(text)).map(({ path }) => path)
			// A calculator or guide that names one here sends signed-out visitors to the login, unattributed:
			// link `appSignupUrl` instead, or add the file to SIGNED_IN_ALLOWED with the reason it is for users.
			expect(users.sort(), name).toEqual(Object.keys(SIGNED_IN_ALLOWED[name] ?? {}).sort())
		}
	})

	it("are never written out by hand, only through appLinks.ts", () => {
		for (const { path, text } of sources) {
			expect(text, path).not.toMatch(/https?:\/\/app\.wonder\.money/)
		}
	})

	it("from the remunerated accounts guide go to signup", () => {
		const guide = sources.find(({ path }) => path === "components/calculators/RemuneratedAccountsGuide.astro")
		expect(guide?.text).toContain('<a href={appSignupUrl(locale)}>{t("tools.remuneratedAccounts.nextStepCta")}</a>')
	})
})

describe("in-calculator links into the app", () => {
	beforeAll(() => {
		// Recharts' ResponsiveContainer measures itself; jsdom has no layout to measure.
		globalThis.ResizeObserver ??= class {
			observe() {}
			unobserve() {}
			disconnect() {}
		}
		writeConsentDecision(window.localStorage, createConsentDecision({ analytics: true, ads: false }))
		installLandingSourceLinks(document)
		// A followed link would navigate the test's window away.
		document.addEventListener("click", (event) => event.preventDefault())
	})

	afterEach(() => {
		cleanup()
		delete document.body.dataset.landingSource
	})

	const LINKS: Array<[string, ToolRouteId, ComponentType<{ locale: Lang }>, string]> = [
		["PPR projection", "toolPprComparison", PprComparisonComp, "tools.pprComparison.projection.appLink"],
		["baby budget planner", "toolHouseholdBudget", HouseholdBudgetCalculatorComp, "tools.householdBudget.baby.nextLink"],
	]

	it.each(LINKS)("the %s's goes to signup with the tool's landing source, in every language", (_name, source, Tool, key) => {
		for (const locale of SUPPORTED_LANGS) {
			document.body.dataset.landingSource = source
			render(<Tool locale={locale} />)
			const link = screen.getByRole("link", { name: getTranslations(locale)(key) }) as HTMLAnchorElement
			expect(link.getAttribute("href"), locale).toBe(appLinks.appSignupUrl(locale))

			link.click()
			expect(new URL(link.href).searchParams.get(LANDING_SOURCE_PARAM), locale).toBe(source)
			cleanup()
		}
	})
})
