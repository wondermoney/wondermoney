import type { BankCountry } from "../src/lib/routes.ts"

export const directoryUrl = "https://enablebanking.com/open-banking-apis"

interface Connector {
	environments: string[]
	psuTypes: string[]
	scopes: string[]
}

export interface DirectoryEntry {
	objectID: string
	name: string
	countries: string[]
	connectors: Record<string, Connector> | null
}

export function countryBanks(code: BankCountry, entries: DirectoryEntry[], expected: number) {
	const unique = new Map(entries.map(row => [row.objectID, row]))
	if (!expected || unique.size !== expected || unique.has("")) {
		throw new Error(`${code}: received ${unique.size} of ${expected} directory entries`)
	}
	const names = new Set<string>()
	for (const { name, countries, connectors } of unique.values()) {
		// countries lists markets served. The singular country is the bank's home address.
		if (!countries.includes(code)) throw new Error(`Unexpected market for ${name}`)
		// A bank can satisfy the three search filters across different connections.
		if (Object.values(connectors ?? {}).some(c => c.environments.includes("production")
			&& c.psuTypes.includes("personal") && c.scopes.includes("aisp"))) {
			// These names are also embedded in the page's JSON-LD script.
			if (name.includes("<")) throw new Error(`Invalid directory name for ${code}`)
			names.add(name.trim().normalize())
		}
	}
	if (!names.size || names.has("")) throw new Error(`Invalid bank names for ${code}`)
	return [...names].sort((a, b) => a.localeCompare(b, "en"))
}
