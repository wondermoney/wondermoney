// GET /indexnow-key.txt: the IndexNow key, which search engines fetch to check that a submission
// came from this site (src/lib/indexNow.ts). Read at request time, so it follows the environment
// variable; 404 when none is set.
import type { APIRoute } from "astro"
import { indexNowKeyResponse } from "@/lib/indexNow"

export const prerender = false

export const GET: APIRoute = () => indexNowKeyResponse(process.env)
