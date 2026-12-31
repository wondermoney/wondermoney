// Read only the public directory's own search results, with no bank credentials.
// Install Playwright in a temporary directory, outside the application dependency tree.
// npm install --prefix "$TMPDIR/directory" playwright@1.65.2
// "$TMPDIR/directory/node_modules/.bin/playwright" install chromium
// NODE_PATH="$TMPDIR/directory/node_modules" node scripts/refresh-bank-coverage.mjs
import { createRequire } from "node:module"
import { writeFile } from "node:fs/promises"
import { BANK_COUNTRIES } from "../src/lib/routes.ts"
import { countryBanks, directoryUrl } from "./bank-coverage.ts"

const { chromium } = createRequire(import.meta.url)("playwright")
const regions = new Intl.DisplayNames("en", { type: "region" })

async function readCountry(page, code) {
	const rows = []
	let expected
	let query = ""
	const results = async response => {
		if (response.request().resourceType() !== "xhr" || !response.url().includes("algolia")) return false
		const data = await response.json()
		for (const result of data.results ?? []) {
			const params = new URLSearchParams(result.params)
			const filters = JSON.parse(params.get("facetFilters") ?? "[]").flat()
			const wanted = ["scopes:aisp", "environments:production", "open_banking.psu_types:personal", "countries:" + code]
			if (result.hitsPerPage <= 1 || params.get("query") !== query || filters.length !== wanted.length ||
				!wanted.every(filter => filters.includes(filter))) continue
			if (query === "") expected = result.nbHits
			rows.push(...result.hits)
			return true
		}
		return false
	}
	const read = async action => {
		await Promise.all([page.waitForResponse(results, { timeout: 60000 }), action()])
		if (rows.length) await page.locator(".bank-card").first().waitFor()
	}
	await page.route("**/*", route => ["image", "font", "media"].includes(route.request().resourceType()) ? route.abort() : route.continue())
	await page.goto(directoryUrl, { waitUntil: "domcontentloaded", timeout: 90000 })
	await page.locator(".bank-card").first().waitFor()
	const chip = name => page.locator(".chips-item").filter({ hasText: new RegExp("^\\s*" + name + "\\s*$", "i") }).first()
	const select = name => chip(name).locator(".chips-item__text").click()
	// The initial results can be visible before the default AISP and PISP chips are active.
	const selected = async (name, checked) => page.waitForFunction(({ name, checked }) =>
		Array.from(document.querySelectorAll(".chips-item")).some(chip =>
			chip.textContent.trim().toLowerCase() === name && chip.classList.contains("chips-item--checked") === checked),
		{ name, checked })
	await selected("aisp", true)
	await selected("pisp", true)
	for (const name of ["pisp", "production", "personal"]) {
		await select(name)
		await selected(name, name !== "pisp")
	}
	await read(() => select(regions.of(code)))
	const more = page.getByText("Show more", { exact: true })
	const paginate = async () => {
		while (await more.isVisible()) {
			const count = await page.locator(".bank-card").count()
			await read(() => more.click())
			await page.waitForFunction(n => document.querySelectorAll(".bank-card").length > n, count)
		}
	}
	await paginate()
	// The directory caps pagination at 1,000. Search the remaining names alphabetically.
	// Always reconcile distinct result IDs with the original total before writing anything.
	for (const prefix of ["vr", "w", "x", "y", "z", "v"]) {
		if (new Set(rows.map(r => r.objectID)).size === expected) break
		query = prefix
		await read(() => page.locator("input[type=search]").fill(query))
		await paginate()
	}
	const names = countryBanks(code, rows, expected)
	console.log(code, expected, "directory results,", names.length, "distinct personal banks")
	return names
}

const browser = await chromium.launch()
try {
	const banks = {}
	for (const code of BANK_COUNTRIES) {
		const page = await browser.newPage({ viewport: { width: 1450, height: 940 } })
		banks[code] = await readCountry(page, code)
		await page.close()
	}
	const snapshot = { checked: new Date().toISOString().slice(0, 10), source: directoryUrl, banks }
	await writeFile(new URL("../src/content/bank-coverage.json", import.meta.url), JSON.stringify(snapshot, null, 2) + "\n")
} finally {
	await browser.close()
}
