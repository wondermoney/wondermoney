// GET /indexnow-key.txt: the IndexNow key, which search engines fetch to check that a submission
// came from this site (src/lib/indexNow.ts). Read at request time, so it follows the environment
// variable; 404 when none is set.
import type { APIRoute } from "astro"
import { indexNowKey } from "@/lib/indexNow"

export const prerender = false

export const GET: APIRoute = () => {
	const key = indexNowKey(process.env)
	if (!key) return new Response("Not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } })
	return new Response(key, {
		headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" },
	})
}
