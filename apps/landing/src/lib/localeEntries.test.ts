import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const libDir = path.dirname(fileURLToPath(import.meta.url));
const cataloguesDir = path.join(libDir, "..", "locales");
const entriesDir = path.join(cataloguesDir, "entries");

const locales = readdirSync(cataloguesDir, { withFileTypes: true })
	.filter((entry) => entry.isDirectory())
	.map((entry) => entry.name)
	.filter((locale) => locale !== "entries");

/** The catalogue's object literal from the generated entry, or undefined when the entry's shape is unexpected. */
function entryPayload(locale: string, entry: string): string | undefined {
	const statement = new RegExp(
		`self\\.__WM_TRANSLATIONS__\\.${locale} = ([\\s\\S]*?);\\s*$`,
	);
	const match = statement.exec(entry);

	return match?.[1];
}

/**
 * The generated entry (`src/locales/entries/<locale>.js`) must stay in step with its catalogue
 * (`src/locales/<locale>/common.json`), or a page would register a dictionary that no longer
 * matches the catalogue its server render used, and hydration would not see what the server
 * saw. The error message names the generator to run.
 */
describe.each(locales)("locale entry %s", (locale) => {
	it("matches its catalogue", () => {
		const catalogue = JSON.parse(readFileSync(path.join(cataloguesDir, locale, "common.json"), "utf8"));
		const entry = readFileSync(path.join(entriesDir, `${locale}.js`), "utf8");
		const payload = entryPayload(locale, entry);

		expect(payload, `Run \`node scripts/generate-locale-entries.mjs\` to regenerate ${locale}.`).toBeDefined();
		expect(JSON.parse(payload!)).toEqual(catalogue);
	});

	it("carries no imports and no exports", () => {
		const entry = readFileSync(path.join(entriesDir, `${locale}.js`), "utf8");
		const statements = entry.split("\n").filter((line) => /^(import|export)\b/.test(line.trim()));

		expect(statements).toEqual([]);
	});

	it("is newer than its catalogue", () => {
		const catalogueStat = statSync(path.join(cataloguesDir, locale, "common.json"));
		const entryStat = statSync(path.join(entriesDir, `${locale}.js`));

		expect(entryStat.mtimeMs).toBeGreaterThanOrEqual(catalogueStat.mtimeMs);
	});
});
