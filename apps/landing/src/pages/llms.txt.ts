import type { APIRoute } from "astro"
import { ROOT_LLMS_LOCALE } from "@/lib/llmsTxt";
// Reads the llms copy per locale, so the server registry must be populated before it runs:
// this endpoint module graph has no `Layout.astro` to do it (`src/pages/llms.txt.ts`).
import "@/lib/translationsServer";
import { llmsTxtResponse } from "@/lib/llmsTxtRoute"

export const prerender = true

export const GET: APIRoute = () => llmsTxtResponse(ROOT_LLMS_LOCALE)
