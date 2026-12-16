// GET /.well-known/mcp-registry-auth: the proof that we control wonder.money, which the official
// MCP Registry reads before it lets a maintainer publish under `money.wonder/*` (server.json at
// the repository root; docs/mcp-directories.md has the steps). It is the public half of an
// Ed25519 key pair: the private key stays with the maintainer, never in this repository. A new
// key pair means replacing this line and deploying the site.
//
// An endpoint rather than a file in public/, so the response is text/plain (a file without an
// extension gets no such type) and, like every endpoint, it skips the locale routing. The
// registry fetches it with `User-Agent: mcp-registry/1.0` and wants a 200, not a redirect.
import type { APIRoute } from "astro"

const MCP_REGISTRY_AUTH = "v=MCPv1; k=ed25519; p=B3xb71HKwTQEQZICe9Rny40gb+T5Z1xEO/FXki//49M="

export const prerender = false

export const GET: APIRoute = () =>
	new Response(MCP_REGISTRY_AUTH, {
		headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" },
	})
