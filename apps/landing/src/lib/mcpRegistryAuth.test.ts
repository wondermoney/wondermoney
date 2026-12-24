import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { GET, prerender } from "../pages/.well-known/mcp-registry-auth"
import { getLegacyRedirects } from "./legacySlugs"

// The MCP Registry's HTTP domain proof for `money.wonder/*` (server.json, docs/mcp-directories.md).
// The registry compares the body with the key the maintainer signs in with, so it must be this
// line exactly: the public half of the key pair, nothing around it.
const PROOF = "v=MCPv1; k=ed25519; p=B3xb71HKwTQEQZICe9Rny40gb+T5Z1xEO/FXki//49M="

describe("/.well-known/mcp-registry-auth", () => {
	it("answers 200 with exactly the proof line, as plain text", async () => {
		const response = await GET({} as never)
		expect(response.status).toBe(200)
		expect(response.headers.get("content-type")).toBe("text/plain; charset=utf-8")
		expect(await response.text()).toBe(PROOF)
	})

	it("is rendered on request, so the type comes from the response and not a file extension", () => {
		expect(prerender).toBe(false)
	})

	it("matches none of the site's redirects", () => {
		const { redirects } = JSON.parse(readFileSync(new URL("../../redirects.json", import.meta.url), "utf8")) as {
			redirects?: { source: string }[]
		}
		// redirects.json's path patterns, roughly (Astro's legacy redirects are literal paths): `:name*` and `:name+` span segments, `:name` is one.
		const matches = (source: string, path: string) =>
			new RegExp(
				`^${source
					.replace(/[.?^$|()[\]{}\\]/g, "\\$&")
					.replace(/:\w+[*+]/g, ".*")
					.replace(/:\w+/g, "[^/]+")}$`,
			).test(path)
		expect(matches("/:locale/net-worth-app", "/.well-known/net-worth-app")).toBe(true)
		for (const { source } of [...(redirects ?? []), ...getLegacyRedirects()]) {
			expect(matches(source, "/.well-known/mcp-registry-auth"), source).toBe(false)
		}
	})
})
