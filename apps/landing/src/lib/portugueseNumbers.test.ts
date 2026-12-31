import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"

import { expect, it } from "vitest"

/*
 * Numbers written by hand on the Portuguese pages follow the ones the calculators print: a dot
 * never groups digits ("4200 €", "18 000 €", not "4.200 €"), as `toIntlLocale` explains.
 */
const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8")
const files = [
	"src/locales/pt/common.json",
	...["glossary", "guides", "monthly"].flatMap((collection) => {
		const folder = `src/content/${collection}/pt`
		const names = existsSync(folder) ? readdirSync(folder) : []
		return names.filter((name) => name.endsWith(".md")).map((name) => `${folder}/${name}`)
	}),
]

it("groups no digits with a dot in the Portuguese texts", () => {
	expect(files.length).toBeGreaterThan(10)
	const dotted = files.flatMap((file) =>
		// Not a date's milliseconds (10:00:00.000Z).
		[...read(file).matchAll(/.{0,30}(?<![\d.,:])\d{1,3}(?:\.\d{3})+(?!\d|\.\d|Z)/g)].map((match) => `${file}: ${match[0]}`),
	)
	expect(dotted).toEqual([])
})
