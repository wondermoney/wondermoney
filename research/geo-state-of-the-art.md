# GEO / AEO / LLM SEO — State of the Art

**Researched:** 2026-12-01. **Scope:** How to make websites and landing pages visible to and citable by AI answer engines (ChatGPT search, Claude, Gemini, Perplexity, Google AI Overviews / AI Mode), as of late 2026.

> **Re-verified 2026-12** (issue #937): every source in §2.1 was re-read on the vendor's own page, and the §4 numbers were checked against the newest versions of each study.
>
> - **Roster:** no new robots.txt crawler from OpenAI, Anthropic, Google or Perplexity. Meta documents a fifth bot, `Meta-ExternalFetcher` (user-initiated fetches that may bypass robots.txt), which this doc was missing. Anthropic (`Claude-Agent`) and OpenAI (ChatGPT cloud browser, signed with Web Bot Auth) now document *agentic browsers* that are controlled at the CDN/firewall, not in robots.txt. Rows added to §2.1.
> - **Bot details:** OAI-SearchBot now sends a full Chrome-style UA (`OAI-SearchBot/1.4`), adds a `robots.txt` marker when fetching robots.txt, and says opted-out sites "can still appear as navigational links". The ~24h propagation is stated by OpenAI, Meta and Perplexity only, not by all vendors (corrected).
> - **aipref:** Anthropic is still the only vendor that honors the `__usage_ai-training` signal. Google's Google-Extended page (updated 2026-11-24) still says early 2027. OpenAI, Meta and Perplexity don't mention it. The mechanism is now a named draft (`draft-kelley-aipref-training-preference-signal-00`, Oct 2026). Added to §2.1.
> - **§4 numbers:** Ahrefs' 58% still holds (no newer study). Seer's figures were stale and are corrected: its 2026 update (Apr 2026) shows AIO-query CTR *rebounding* from 1.3% (Dec 2025) to 2.4% (Feb 2026), and recasts the citation premium as +120% organic clicks per impression vs. uncited (still −38% vs. no-AIO). The "+35%" is the Sep 2025 figure. Cloudflare's 70,900:1 is correct for its June 2025 sample. Cloudflare has published no per-platform ratio after its Dec 2025 Year in Review, and adds 2026 context (training = 52% of crawls).
> - **Citation mix:** re-sampled with Semrush (Jul–Oct 2025) and Meltwater (May 2026). Reddit and Wikipedia shares collapsed in ChatGPT in Sep 2025. YouTube is now the most-cited source across LLMs. Perplexity's top sources no longer include Reddit. Profound's Aug 2025 data is unchanged and is now labeled as a snapshot.
> - **Broken link:** OpenAI's Publishers FAQ (`help.openai.com/en/articles/12627856`) redirected to an unrelated "ChatGPT Atlas retirement" article on 2026-12-01. The `utm_source=chatgpt.com` claim is still quoted in search-index copies of the FAQ, but the live page could not be re-read.
> - **§8:** items now confirmed on `develop` are ticked. New open items 12–14 cover robots.txt rules this pass surfaced (no code changed here).

**Evidence labels used throughout:**

- **(a) Established** — backed by a primary source (official docs) or peer-reviewed/matched-control research.
- **(b) Widely recommended, weakly evidenced** — consistent industry practice, correlational or single-site data.
- **(c) Myth / contradicted** — evidence says it doesn't work.

Note: the "GEO paper" is frequently miscited as `arXiv:2311.09713`; the correct ID is **arXiv:2311.09735** (Aggarwal et al., KDD '24).

---

## 1. TL;DR

1. **The only technical gate that matters is being crawlable and readable in server-rendered HTML.** Most AI crawlers do not execute JavaScript (a). [Vercel/MERJ](https://vercel.com/blog/the-rise-of-the-ai-crawler)
2. **Google says AI Overviews / AI Mode require nothing beyond normal SEO** — be indexed, be crawlable, no special markup, and it explicitly ignores `llms.txt` (a). [Google AI features docs](https://developers.google.com/search/docs/appearance/ai-features), [Google's generative-AI optimization guide](https://developers.google.com/search/docs/fundamentals/ai-optimization-guide)
3. **Content-level tactics with the only experimental support**: adding citations, quotations, and statistics measurably increased citation visibility (+30–40% on the paper's objective metric) — while keyword stuffing did nothing (a, with caveats). [arXiv:2311.09735](https://arxiv.org/abs/2311.09735)
4. **Brand mentions beat backlinks** for AI visibility: across a 75k-brand study, branded web mentions correlated 0.66–0.71 with AI mentions while link metrics were weak (b — correlational). [Ahrefs](https://ahrefs.com/blog/ai-brand-visibility-correlations/)
5. **Traffic math has changed**: AI Overviews cut position-1 organic CTR by ~58% as of Dec 2025 (b; still Ahrefs' latest as of 2026-12), and AI platforms crawl orders of magnitude more than they refer — Anthropic measured at 70,900:1 crawl-to-refer on Cloudflare in June 2025 and ~25,000–100,000:1 for the rest of 2025 (a, methodology caveat in source). [Ahrefs](https://ahrefs.com/blog/ai-overviews-reduce-clicks-update/), [Cloudflare](https://blog.cloudflare.com/ai-search-crawl-refer-ratio-on-radar/), [Cloudflare 2025 Year in Review](https://blog.cloudflare.com/radar-2025-year-in-review/)
6. **Being cited is worth it**: pages cited in an AI Overview saw ~35% higher organic CTR than comparable uncited pages in Seer's Sep 2025 data; its 2026 update puts the premium at +120% organic clicks per impression — though still 38% below queries with no AIO at all (b). [Seer Interactive](https://www.seerinteractive.com/insights/aio-impact-on-google-ctr-2026-update)

---

## 2. How AI crawlers work, and how to allow / block them

### 2.1 The agent roster (all (a) — vendor documentation)

| Vendor | User agent | Purpose | Robots.txt honored? | Notes |
| --- | --- | --- | --- | --- |
| OpenAI | `GPTBot` | Model training | Yes | Disallow = excluded from training future models |
| OpenAI | `OAI-SearchBot` | **ChatGPT Search index** | Yes | Blocking it removes you from ChatGPT search answers (opted-out sites "can still appear as navigational links"). Allow this one if you want AI-search visibility. ~24h for changes to take effect. UA is now Chrome-style (`… Chrome/131 … OAI-SearchBot/1.4`), with a `robots.txt` marker when fetching robots.txt (GPTBot too) — OpenAI documents no change in JS rendering |
| OpenAI | `ChatGPT-User` | User-triggered fetches in ChatGPT | "May not apply" (user-initiated) | Explicitly **not** used for search-inclusion decisions |
| OpenAI | `OAI-AdsBot` | Ad landing-page validation | Yes | Not used for model training |
| OpenAI | ChatGPT cloud browser ("ChatGPT Agent") | Agentic browsing on a user's behalf | No — not a crawler; managed at CDN/firewall | *Added 2026-12.* Signs requests with Web Bot Auth (RFC 9421, `Signature-Agent: "https://chatgpt.com"`); Akamai, Cloudflare, HUMAN and Vercel verify it automatically ([OpenAI agent access](https://developers.openai.com/commerce/agent-access)) |
| Anthropic | `ClaudeBot` | Model training | Yes | Also supports `Crawl-delay`; since 2026-10-30 Anthropic honors the IETF aipref draft "no AI training" signal, with explicit `ClaudeBot` rules taking priority |
| Anthropic | `Claude-User` | User-initiated fetches | Controls access; user-initiated | Disabling reduces visibility in user-directed web search |
| Anthropic | `Claude-SearchBot` | Search index for Claude search | Yes | Disabling reduces visibility/accuracy in search results |
| Anthropic | `Claude-Agent` (UA token) | Anthropic-hosted browser doing tasks for a user (e.g. Claude Duet) | No — not one of Anthropic's robots; managed at CDN/firewall | *Added 2026-12.* Real browser UA plus `Claude-Agent/1.0`; verify against IPs at `claude.com/.well-known/sail` ([Anthropic hosted browsers](https://support.claude.com/en/articles/18234133)) |
| Google | `Googlebot`, `GoogleOther` | Search index → also grounds **AI Overviews & AI Mode** | Yes | Googlebot is the *only* control for AIO/AI Mode; Google-Extended is separate (see below). Use Search Console's "Search generative AI control" for grounding in AI features. Google plans support for a shared `__usage_ai-training` preference signal in early 2027 |
| Google | `Google-Extended` (token, not a crawler) | Gemini training + non-Search grounding | Yes | **Does not affect Search, AI Overviews, or AI Mode inclusion**; not a ranking signal |
| Perplexity | `PerplexityBot` | Search index | Yes | Not used for model training |
| Perplexity | `Perplexity-User` | User-triggered fetches | "Generally ignores robots.txt" (user-requested) | Block via WAF/IP ranges if needed; IP lists published as JSON endpoints |
| Meta | `Meta-ExternalAgent` | AI training / experiments | Yes | |
| Meta | `Meta-WebIndexer` | **Meta AI search index** | Yes | "Allowing it helps us cite and link to your content in Meta AI" |
| Meta | `Meta-ExternalFetcher` | User-initiated fetches, incl. agentic AI tasks | "May bypass robots.txt" (user-requested) | *Added 2026-12* (was missing from this table) |
| Meta | `Meta-ExternalAds`, `FacebookExternalHit` | Ads, link previews | Yes (FBExternalHit may bypass for security checks) | |
| ByteDance | `Bytespider` | Training | Reported to ignore robots.txt (b) | Block by IP/WAF if unwanted |
| ByteDance | `TikTokSpider` | TikTok search / link fetches | Unconfirmed (b) | *Added 2026-12 (#946).* No TikTok documentation; token seen in traffic and in bot directories |
| Google | `Google-CloudVertexBot` | Crawls a site its owner asks for, to build Vertex AI agents | Yes | *Added 2026-12 (#946).* Listed in Google's common crawlers |
| Apple | `Applebot-Extended` (token, not a crawler) | Whether Applebot's pages train Apple's foundation models | Yes | *Added 2026-12 (#946).* Doesn't affect Apple's search features |
| Amazon | `Amazonbot` | Improves Amazon products; "may be used to train Amazon AI models" | Yes | *Added 2026-12 (#946).* No `Crawl-delay` |
| Amazon | `Amzn-SearchBot` | Amazon search (Alexa, Rufus) | Yes | *Added 2026-12 (#946).* Not used for training; ~24h for changes |
| Mistral | `MistralAI-User` | User-triggered fetches in Le Chat | User-initiated; compliance not stated in what was read | *Added 2026-12 (#946).* Not used for training; Mistral also lists `MistralAI-Index` and `MistralAI-Training`, not named here yet |
| DuckDuckGo | `DuckAssistBot` | Fetches for DuckAssist AI answers | Reported yes (b) | *Added 2026-12 (#946).* Not used for training; IPs at `duckduckgo.com/duckassistbot.json`; DuckDuckGo's own page not re-read |
| xAI | `xAI-Grok` | Grok fetches | Unconfirmed (b) | *Added 2026-12 (#946).* xAI publishes no crawler documentation; token from observed traffic, and one log study says Grok mostly sends browser UAs |

Sources: [OpenAI crawlers overview](https://developers.openai.com/api/docs/bots), [OpenAI Publishers FAQ](https://help.openai.com/en/articles/12627856) (redirected to an unrelated article on 2026-12-01), [OpenAI cloud-browser access](https://developers.openai.com/commerce/agent-access), [Anthropic hosted browsers](https://support.claude.com/en/articles/18234133), [Anthropic crawler help article](https://support.claude.com/en/articles/8896518-does-anthropic-crawl-data-from-the-web-and-how-can-site-owners-block-the-crawler), [Google: Google-Extended](https://developers.google.com/crawling/docs/google-extended), [Google: AI features and your website](https://developers.google.com/search/docs/appearance/ai-features), [Perplexity crawlers](https://docs.perplexity.ai/docs/resources/perplexity-crawlers), [Meta web crawlers](https://developers.facebook.com/documentation/sharing/webmasters/web-crawlers), [Google common crawlers](https://developers.google.com/crawling/docs/crawlers-fetchers/google-common-crawlers), [Amazon crawlers](https://developer.amazon.com/amazonbot), [Apple: About Applebot](https://support.apple.com/en-us/119829), [Mistral crawlers](https://docs.mistral.ai/robots), [DuckAssistBot](https://duckduckgo.com/duckduckgo-help-pages/results/duckassistbot).

Practical notes (a): OpenAI, Anthropic (`claude.com/crawling/bots.json`), Google and Perplexity all publish verifiable IP ranges as JSON endpoints; Perplexity explicitly recommends matching **both** user-agent and IP in WAF rules. OpenAI, Meta and Perplexity say robots.txt changes can take up to ~24h to be respected (corrected 2026-12: Anthropic's and Google's pages give no figure).

**Training-preference signal (aipref), status 2026-12 (a):** the mechanism is a robots.txt group keyed by a policy token, `User-Agent: __usage_ai-training` + `Disallow: /`, specified in the individual draft [draft-kelley-aipref-training-preference-signal-00](https://www.ietf.org/archive/id/draft-kelley-aipref-training-preference-signal-00.html) (Oct 2026, Anthropic author; not yet an IETF working-group document). The draft says wildcard (`User-Agent: *`) groups must not be read as the signal. The aipref WG's vocabulary and attachment drafts are still in progress. Adoption: **Anthropic** honors it since 2026-10-30, with explicit `ClaudeBot` rules taking priority. **Google** still says "early 2027" (page updated 2026-11-24). **OpenAI, Meta and Perplexity** don't mention it in their crawler docs.

**Agentic browsers are a new, separate class (a):** Anthropic (`Claude-Agent`) and OpenAI (ChatGPT cloud browser) now document hosted browsers that act for a user. Both say these are not their robots and are controlled by CDN/firewall rules that verify IPs or signatures, not by robots.txt. A bot-protection layer that blocks them stops users from completing tasks on the site through the assistant.

### 2.2 Do AI crawlers execute JavaScript? Mostly no. (a)

Vercel + MERJ analyzed crawler behavior across Vercel's network (incl. nextjs.org), published Dec 2024, updated 2025 ([The rise of the AI crawler](https://vercel.com/blog/the-rise-of-the-ai-crawler)):

- **No JavaScript execution** by: OpenAI (OAI-SearchBot, ChatGPT-User, GPTBot), Anthropic (ClaudeBot), Meta (Meta-ExternalAgent), ByteDance (Bytespider), Perplexity (PerplexityBot), Common Crawl (CCBot). ChatGPT and Claude *fetch* JS files (11.5% / 23.8% of fetches) but never execute them.
- **Exceptions**: Google (Gemini rides Googlebot's full-Chromium rendering) and AppleBot.
- Scale (one month, Vercel network): Googlebot 4.5B fetches; GPTBot 569M; Claude 370M; AppleBot 314M; PerplexityBot 24.4M. AI crawlers combined ≈ 28% of Googlebot volume.
- AI crawlers are sloppy: ChatGPT spent 34.8% of fetches on 404s and 14.4% on redirects (vs. 8.2% / 1.5% for Googlebot) — keep redirects and sitemaps clean.
- All AI crawlers studied operated from US data centers.

Vercel's follow-up billion-request study doubles down: server-render critical content, then make it *extractable* — "AI models prioritize semantic depth and clear structure" ([How AI is changing SEO](https://vercel.com/i/how-ai-is-changing-seo)).

### 2.3 The access-control arms race (a)

- **Cloudflare AI Crawl Control** (GA since late 2025): per-category AI bot allow/block; [pay-per-crawl](https://blog.cloudflare.com/introducing-pay-per-crawl/) charges bots per fetched path (HTTP 402). Cloudflare declared July 1, 2025 "Content Independence Day" and now publishes **crawl:refer ratios** per AI platform on [Cloudflare Radar](https://blog.cloudflare.com/ai-search-crawl-refer-ratio-on-radar/): in the June 2025 sample, Anthropic made ~70,900 HTML requests per referred visit; the trend is "more crawls, fewer referrals" (caveat: web-only referral counts may overstate ratios; native-app referrals carry no Referer header).
  - *Re-verified 2026-12:* Cloudflare's newest per-platform figures are in its [2025 Year in Review](https://blog.cloudflare.com/radar-2025-year-in-review/) (Dec 2025). Anthropic peaked near 500,000:1 early in 2025, then ran ~25,000–100,000:1 from May. OpenAI peaked at ~3,700:1 in March. Perplexity stayed below 200:1 from September. The [Aug 2025 crawl-to-click post](https://blog.cloudflare.com/crawlers-click-ai-bots-training/) gives Anthropic at 38,000:1 in July 2025 (from 286,000:1 in January), OpenAI at 1,091:1 and Perplexity at 195:1. Cloudflare's [one-year-on report](https://blog.cloudflare.com/agentic-internet-bot-report/) (Jul 2026) adds no new ratio table but says 52% of crawler requests were for AI training by June 2026 (22% in spring 2025), and Google still sends ~88% of referral traffic. A third-party monthly report built on Radar data (Oct 2026, figures as read 2026-12-01) claims Perplexity rose to ~4,049:1 (from 111:1 in January 2026) and Anthropic fell to ~484:1, below OpenAI, which it attributes to ChatGPT links no longer passing a referrer ([Seomator](https://seomator.com/blog/crawl-to-refer-ratio-ai-crawlers-llm-bots)). This is unconfirmed on Cloudflare's own pages, so treat it as (b) until re-read on Radar. If ChatGPT really stopped sending a Referer, referrer-based GA4 rules (§6) would undercount it, and `utm_source=chatgpt.com` becomes the main signal.
- Consequence for strategy (b): blocking training crawlers (GPTBot/ClaudeBot) does **not** by itself remove you from answer engines — blocking `OAI-SearchBot`/`Claude-SearchBot`/`PerplexityBot` does. Decide per purpose, not with one blanket block.

---


<!-- merged from the earlier draft: unique rows/notes -->
Sources: [OpenAI crawlers overview](https://developers.openai.com/api/docs/bots), [OpenAI Publishers FAQ](https://help.openai.com/en/articles/12627856) (redirected to an unrelated article on 2026-12-01), [OpenAI cloud-browser access](https://developers.openai.com/commerce/agent-access), [Anthropic hosted browsers](https://support.claude.com/en/articles/18234133), [Anthropic crawler help article](https://support.claude.com/en/articles/8896518-does-anthropic-crawl-data-from-the-web-and-how-can-site-owners-block-the-crawler), [Google: Google-Extended](https://developers.google.com/crawling/docs/google-extended), [Google: AI features and your website](https://developers.google.com/search/docs/appearance/ai-features), [Perplexity crawlers](https://docs.perplexity.ai/docs/resources/perplexity-crawlers), [Meta web crawlers](https://developers.facebook.com/documentation/sharing/webmasters/web-crawlers).
## 3. Technical foundations

### 3.1 What Google officially says (a)

From [AI features and your website](https://developers.google.com/search/docs/appearance/ai-features) and [Optimizing for generative AI features](https://developers.google.com/search/docs/fundamentals/ai-optimization-guide):

- AI Overviews and AI Mode are grounded in the **regular Search index** via RAG plus **query fan-out** (multiple concurrent subtopic searches). "There are no additional requirements to appear in AI Overviews or AI Mode, nor other special optimizations necessary."
- Eligibility = indexed + eligible for a snippet in Search. Blocking Googlebot from a section removes it from AI Mode too.
- **"You don't need to create new machine readable files, AI text files, or markup"** — Google Search does not use llms.txt. Structured data isn't required for AI features (keep it for rich results); ensure structured data matches visible text.
- Measurement: the **Generative AI performance report** in Search Console (AI-features traffic sits inside the "Web" search type); Google warns that no third-party tool has access to its internal ranking/AI systems.
- Google explicitly warns against scaled page creation targeting every fan-out variant (scaled content abuse policy).

### 3.2 llms.txt (b/c)

- The proposal ([llmstxt.org](https://llmstxt.org/), v2.1) asks sites to publish `/llms.txt` (a curated Markdown index) and `.md` versions of pages. Adoption is real in one niche: **developer documentation** — OpenAI, Anthropic, and Gemini publish llms.txt for their own docs; docs platforms generate them; Chrome Lighthouse can check for one. OpenAI's own docs serve Markdown at `.md` URLs.
- **No major AI answer engine has committed to using it for answer generation.** Google explicitly states Search ignores it. Third-party crawlers and developer tools (Cursor, some AEO vendors) do read it (b). Practical stance: harmless, cheap, plausibly useful for agentic/code contexts; expect zero direct effect on ChatGPT/Google citations today. Evidence reviews concur it's unproven for rankings ([Layer3 Labs guide](https://www.layer3labs.io/guides/llms-txt-explained)).

### 3.3 Server-side rendering / static HTML (a)

Given §2.2, the single highest-leverage technical decision is serving meaningful HTML without JS execution. Astro-style static/SSR output is ideal: content, titles, meta descriptions, headings, and navigation must exist in the raw HTML response. JSON embedded in the initial HTML (e.g., RSC payloads) *is* read by some models, but treat client-rendered-only content as invisible to the non-Google AI channel.

### 3.4 Other technical factors (a/b)

- **Sitemaps & clean URLs**: matter more than before — AI crawlers waste 35%+ of fetches on 404s/redirects; current sitemaps and stable redirects help them find real pages (a, Vercel).
- **Metadata**: titles/descriptions are what surface in ChatGPT search citations and link cards (b).
- **Heading structure & semantic HTML**: Google recommends clear heading structure "for readers"; Vercel/industry data indicates structure aids extraction (a/b).
- **Freshness**: LLMs blend training data + retrieval; Vercel observed models often answer from cache even when they claim to have fetched. Keep dates, versioned docs, and updated stats visible (b).

---

## 4. Content strategy: what the evidence supports

### 4.1 The GEO paper (a, with caveats)

Aggarwal et al., *GEO: Generative Engine Optimization*, KDD '24 ([arXiv:2311.09735](https://arxiv.org/abs/2311.09735)) — benchmark of 10K queries (GEO-bench), 2-step RAG generative engine (top-5 Google results → gpt-3.5-turbo), also validated on Perplexity.ai:

- Nine content "methods" tested. **Top performers: Cite Sources, Quotation Addition, Statistics Addition → +30–40% on Position-Adjusted Word Count, +15–30% on Subjective Impression; "up to 40%" visibility lift** vs. baseline.
- **Keyword stuffing: "little to no improvement."**
- Effects are **domain-dependent** (e.g., quotes work better in some verticals than others).
- Caveats (see [critique](https://sandboxseo.com/generative-engine-optimization-experiment/)): simulated engine (GPT-3.5 + Google top-5), 2023-era models, evaluation partly by LLM judging; treat effect sizes as directional, not exact. Direction has nonetheless held up in later industry data.

### 4.2 Correlational studies (b)

**Ahrefs, 75,000 brands** ([Dec 2025](https://ahrefs.com/blog/ai-brand-visibility-correlations/); Spearman correlations, "correlation ≠ causation"):

| Factor | Correlation with AI visibility |
| --- | --- |
| YouTube mentions | ~0.737 (strongest, all three platforms) |
| Branded web mentions | 0.66–0.71 |
| Branded anchors | 0.63 (AI Mode) / ~0.51–0.53 elsewhere |
| Branded search volume | 0.35–0.47 |
| Domain Rating | 0.27–mid-tier |
| Number of backlinks / URL rating | very weak |
| Number of site pages | ~0.19 (almost none) |

Takeaways: mentions across many third-party contexts (blogs, YouTube titles/transcripts, lists) beat link-building for AI visibility; AI Mode is the most "established-brand"-weighted surface; ChatGPT the least gated by classic authority metrics; all three assistants largely mention the same brands (pairwise overlap 0.75–0.82).

**Profound** (AI-visibility vendor; large but proprietary datasets):

- 680M citations (Aug 2024–Jun 2025; page last updated Aug 2025, unchanged at 2026-12 — treat as a snapshot) ([AI Platform Citation Patterns](https://www.tryprofound.com/blog/ai-platform-citation-patterns)): **Wikipedia is ChatGPT's top source (7.8% of citations)**; Reddit leads Google AI Overviews (2.2%) and Perplexity (6.6%). Different platforms source differently — you cannot use one strategy for all.
- 700K+ ChatGPT conversations with citations, Q4 2025 ([How ChatGPT sources the web](https://www.tryprofound.com/blog/chatgpt-citation-sources)): only ~18% of conversations trigger a web search; citations concentrate on **turn 1** (12.6% of turns with citations at turn 1 vs 3.0% at turn 20); ~6 unique citations per cited conversation; top-10 domains capture only 12% of citations (Gini 0.8 — "wide but shallow"); **sources travel in packs** (co-citation clusters: you're cited alongside your category's trusted domains).

**Citation mix re-sampled 2026-12** (b — vendor datasets with different metrics: share of citations, share of responses and raw counts are not comparable to each other):

- **Semrush, most-cited domains** (weekly snapshots, Jul 14–Oct 12 2025; [study](https://www.semrush.com/blog/most-cited-domains-ai/)): in ChatGPT, Reddit fell from ~60% of responses to ~10% and Wikipedia from ~55% to <20% around mid-Sep 2025 (timed with Google dropping the `num=100` parameter). Both stayed ChatGPT's top two domains. AI Mode was steadier, led by LinkedIn (~15% of responses), YouTube and Reddit, and cited Wikipedia in only ~2–3%. Perplexity's top sources were Reddit, LinkedIn, NIH, Microsoft and Google, with Reddit declining.
- **Meltwater, AI Search Visibility Report** (8M+ citations across eight LLMs, May 2026; [report](https://www.meltwater.com/en/blog/ai-search-visibility-report-june-2026)): **YouTube is the most-cited source overall** (188,863 citations, +56% MoM), followed by Reddit (111,860), NIH (91,227) and Wikipedia (83,191, +55% MoM). **ChatGPT** cites mainly Wikipedia and NIH, with no meaningful YouTube or Reddit volume. **Perplexity's** top sources are YouTube, Wikipedia and **NerdWallet**, with Reddit absent from its top profile (contrast Profound's 2025 "Reddit leads Perplexity"). Claude leans on Statista and NIH, and Google AI Mode drives the most YouTube and Reddit volume.
- Net change vs. the Profound snapshot: Wikipedia is still ChatGPT's anchor; Reddit's role has shrunk in ChatGPT and Perplexity; YouTube has grown into the largest cross-platform source. For a personal-finance site, NerdWallet's place in Perplexity's top three shows that finance-specific editorial sources can win citations from the platforms (the "be the source after Wikipedia" point in §4.4).

**Semrush** ([AI Overviews study](https://www.semrush.com/blog/semrush-ai-overviews-study/), 10M+ keywords + Datos clickstream, Jan–Nov 2025): AIOs appeared on 6.5% of queries in Jan 2025 → 24.6% in July → 15.7% in Nov 2025; informational share of AIO queries fell from 91% to 57% as commercial (8.2%→18.6%), transactional (2.0%→13.9%) and navigational (0.8%→10.3%) shares grew; zero-click rate on AIO keywords *declined* 33.75%→31.53% when comparing the same keywords before/after AIO introduction — AIOs cluster on queries that were already unlikely to get clicks. The [AI Visibility Index](https://ai-visibility-index.semrush.com/methodology) (126M US prompts) is now the reference dataset for share-of-voice in AI answers.

### 4.3 Traffic impact (b, large-sample)

- Ahrefs (300K keywords, GSC data): presence of an AIO cut position-1 organic CTR by **34.5%** (Apr 2025), rising to **58%** by Dec 2025 ([update](https://ahrefs.com/blog/ai-overviews-reduce-clicks-update/), published Feb 2026; re-checked 2026-12, no newer edition).
- Seer Interactive, Sep 2025 update (3,119 informational queries, 42 brands, 25.1M impressions, Jun 2024–Sep 2025): organic CTR on AIO queries fell **1.76% → 0.61% (−61%)**, paid −68%; **pages cited in the AIO saw ~35% higher organic CTR** than comparable uncited ones ([Sep 2025 update](https://www.seerinteractive.com/insights/aio-impact-on-google-ctr-september-2025-update), [SEL write-up](https://searchengineland.com/google-ai-overviews-drive-drop-organic-paid-ctr-464212)).
- Seer Interactive, 2026 update (v3, Apr 2026; 53 brands, 5.47M queries, 2.43B organic impressions, Jan 2025–Feb 2026) — *corrected 2026-12: the decline did **not** continue.* Organic CTR on AIO queries **rebounded from 1.3% (Dec 2025) to 2.4% (Feb 2026)**, and "No AIO" CTR rose from 2.8% to 3.8% over the same window. Being cited gives **+120% organic clicks per impression vs. not cited, but −38% vs. no AIO**. Uncited AIO CTR fell 67% over 2025. ~36% of informational queries show an AIO (8% commercial, 5% transactional). Comparison queries trigger an AIO 95.4% of the time and question queries 85.9%. Seer cautions against forecasting from two months of data and can't prove that citation causes the CTR premium ([2026 update](https://www.seerinteractive.com/insights/aio-impact-on-google-ctr-2026-update)). No v4 found as of 2026-12.
- Pew Research (n=68,879 searches, Jul 2025): users click a traditional result 8% of the time when an AIO is present vs 15% without (~47% relative drop) (b).
- Corroborating the "worth being cited" thesis: Ahrefs found >80% of its own AI-search referral traffic lands on just three page types — **free tools (36%), product pages (23%), homepage (20%)** — not blog posts ([Ahrefs](https://ahrefs.com/blog/ai-search-traffic-by-page-type-ahrefs/); single-site caveat). Semrush (Jun 2025, 500+ topics) reported AI-referred visitors convert at ~4.4× organic visitors (b, vendor study).

### 4.4 Content formats that recur across studies (b)

- **Original statistics, quotable one-line claims, and clear attributions** (per GEO paper + practitioner consensus).
- **"Be the source after Wikipedia"**: you won't out-rank Wikipedia/Reddit for baseline facts; win the specific, current, experience-based angle they can't cover (Profound).
- **Optimize for the first question of a research journey** ("what is / how does / best way to"), where citations concentrate (Profound).
- **Comparison pages, methodology/numbers pages, and pages that answer fan-out subquestions** — Google's own fan-out framing implies covering the subtopics of your topic (a: the mechanism is documented; b: the optimization implication). Caveat added 2026-12: "X vs Y" comparison queries are the most AIO-exposed query class (95.4% AIO rate, Seer 2026), so comparison pages win mainly by being *cited*, not by the classic blue-link click.
- **Third-party presence** (reviews, listicles, YouTube, Reddit, Wikipedia) correlates more strongly with AI mentions than on-site optimization alone (Ahrefs, Profound). Google explicitly warns against manufacturing inauthentic mentions (a).

---

## 5. What does NOT work (or is unproven)

| Claim | Verdict | Evidence |
| --- | --- | --- |
| `llms.txt` boosts AI rankings/citations | **(c) for Google (explicitly ignored); (b/unproven) for ChatGPT & Claude** | [Google optimization guide](https://developers.google.com/search/docs/fundamentals/ai-optimization-guide); [Layer3 Labs](https://www.layer3labs.io/guides/llms-txt-explained); no engine has committed to consuming it for answers |
| Adding schema.org JSON-LD boosts AI citations | **(c)** | Ahrefs matched test: 1,885 pages adding JSON-LD vs 4,000 controls — no uplift in AI Mode (+2.4%, ns) or ChatGPT (+2.2%, ns), −4.6% in AIO ([Ahrefs](https://ahrefs.com/blog/schema-ai-citations/), [SEJ](https://www.searchenginejournal.com/schema-markup-didnt-move-ai-citations-in-ahrefs-test/574568/)); Google: "no special schema.org structured data that you need to add" |
| FAQPage schema → 41% vs 15% citation rate | **(c)** as a causal claim — the stat is correlational; a 480-query controlled test found no difference | [The GEO Lab null result](https://thegeolab.net/faq-retrieval-experiment/), [Signals analysis](https://signals.sh/blog/faq-schema-for-ai-citation-41-vs-15-percent) |
| Keyword stuffing / repeating query phrasing | **(c)** | GEO paper: "little to no improvement" |
| "Chunking" content into tiny pieces for AI | **(c)** | Google: no requirement, systems handle multi-topic pages |
| Blocking `Google-Extended` keeps you out of AI Overviews / hurts Search | **(c)** | Google: G-E doesn't affect Search/AIO inclusion; use Search Console's generative-AI control instead |
| Blocking all AI bots protects traffic | **(b/c)** — it removes you from answer surfaces entirely; cite-inclusion can raise CTR (Seer +35%) | See §4.3 |
| Buying "GEO services" that claim internal Google signals | **(c)** | Google: "No third-party tool has access to our internal ranking or AI systems" |
| "AI SEO is completely different from SEO" | **(c)** as stated by Google; the retrieval layer for Google AI features *is* Search | [Google AI features](https://developers.google.com/search/docs/appearance/ai-features) |

---

## 6. Measurement

**(a) Official:**

- **Google Search Console → Generative AI performance report**: impressions/clicks for AI Overviews & AI Mode (inside "Web" search type).
- **OpenAI**: ChatGPT appends `utm_source=chatgpt.com` to referral URLs; publishers allowing OAI-SearchBot can track referrals in analytics ([Publishers FAQ](https://help.openai.com/en/articles/12627856)). Caveat: not every outbound link carries the UTM (b). *2026-12:* the FAQ URL redirected to an unrelated "ChatGPT Atlas retirement" article, so the claim rests on search-index copies of the FAQ until OpenAI re-publishes it. Check that `utm_source=chatgpt.com` still appears in your own analytics.
- **Cloudflare Radar → AI Insights**: per-platform crawl:refer ratios and bot traffic shares.

**(b) Analytics practice:**

- GA4: build a custom channel group with a regex covering `chatgpt.com|chat.openai.com|perplexity.ai|claude.ai|gemini.google.com|copilot.microsoft.com|bing.com/chat|grok.com|meta.ai` etc., filter `utm_source=chatgpt.com`, and treat the rest of AI-influenced traffic as unattributable (copy-paste links arrive as Direct; native apps send no referrer). AI referrals were roughly ~1% of sessions industry-wide in 2026 — a partial view by construction.
- Track **citations/mentions**, not just traffic: Ahrefs Brand Radar, Semrush AI Visibility Index, Profound, Otterly.ai and similar AEO trackers sample prompts and log citations. Use them for share-of-voice trendlines, not as ground truth (Google's caveat applies).

---

## 7. Evidence-tier summary

**(a) Established** — official docs + controlled/peer-reviewed:
- Robots.txt tokens per vendor and their exact scope (§2.1); IP verification; ~24h propagation (OpenAI, Meta, Perplexity). Re-verified 2026-12.
- Agentic browsers (`Claude-Agent`, ChatGPT cloud browser) sit outside robots.txt and are verified by IP list or Web Bot Auth signature (§2.1, added 2026-12).
- The aipref `__usage_ai-training` signal is honored by Anthropic only, with Google planned for early 2027 (§2.1, added 2026-12).
- No major AI crawler executes JS; Google/AppleBot excepted (§2.2).
- Google: no special requirements/markup for AIO/AI Mode; llms.txt ignored; Search Console AI report (§3.1).
- G-E token doesn't affect Search/AIO (§2.1).
- GEO paper: citations/quotes/statistics help; keyword stuffing doesn't (§4.1).
- Cloudflare crawl:refer ratios and AI Crawl Control/pay-per-crawl exist and behave as documented (§2.3).

**(b) Widely recommended, weakly evidenced**:
- Brand-mention building as the top content lever (strong correlations, no causal proof).
- Comparison/FAQ-style/Q&A page formats; "answer the first question" framing.
- Being cited raises CTR (single-vendor studies, large n but proprietary; Seer 2026: +120% vs. uncited, still −38% vs. no AIO).
- Per-platform citation mixes (Profound, Semrush, Meltwater). They shift within a quarter and disagree across vendors (§4.2).
- llms.txt + `.md` pages for agentic/dev contexts.
- AI visitors convert better (vendor studies).
- Bytespider ignoring robots.txt.

**(c) Myth**:
- Schema/FAQ-schema as a citation lever; llms.txt as an SEO lever for Google; keyword stuffing; chunking; blocking Google-Extended to escape AI Overviews; "GEO is a separate discipline from SEO."

---

## 8. Applying to an Astro static landing page

Checklist (in priority order). *Re-verified 2026-12:* an item is ticked only when the vendor evidence behind it still holds **and** the implementation is on `develop` in `apps/landing`. Open GitHub issues are noted inline.

1. **[x] Ship static HTML for all content** — Astro's default SSG is ideal. Verify every claim, price, feature, stat, and CTA exists in the raw HTML (`view-source:` or `curl`), not just after hydration. *(2026-12: 120 of 122 page files set `prerender = true`; the other two are the `/` → `/pt` redirect and the server-rendered 404, both plain HTML. Vendor docs still describe no JS execution for the non-Google crawlers.)*
2. **[ ] Title + meta description per page**, matching on-page H1s; one `h1`, logical `h2/h3` hierarchy.
3. **[x] robots.txt**: allow `OAI-SearchBot`, `PerplexityBot`, `Claude-SearchBot`, `Googlebot`, `Meta-WebIndexer`. Decide deliberately on `GPTBot`/`ClaudeBot`/`Google-Extended` (training) — blocking them doesn't remove you from answer engines. *(2026-12: all allowed; `Meta-WebIndexer` landed with PR #938. Issue #946 extends the named group to the rest of the 2026 roster in §2.1, on the landing site and the docs site alike.)*
4. **[ ] Sitemap** (`@astrojs/sitemap`) submitted via Search Console; 301s clean, no soft 404s (AI crawlers waste 35%+ of fetches on 404s — don't give them more). *(2026-12: sitemap and legacy 301s are generated and checked at build by `scripts/check-sitemap.mjs`; the Search Console submission can't be verified from the repo.)*
5. **[ ] Add quotable, citable content**: specific numbers, original stats, short quotable definitions, named sources with links ("Statistics Addition" + "Quotation Addition" + "Cite Sources" are the only experimentally validated content tactics).
6. **[ ] Answer the "first question"** of your buyer's research journey in plain language near the top of the page (definition, comparison table, pricing, "best X for Y").
7. **[x] Keep schema.org minimal** (`Organization`, `Product`, `FAQPage` where organic rich results matter) — do it for rich results, not expecting AI citation gains. *(2026-12: `StructuredData.astro` emits Organization/SoftwareApplication/FAQPage etc. The build check makes JSON-LD parse and makes FAQPage match the visible text, which Google's guidance still requires.)*
8. **[ ] Optional, low-cost:** publish `/llms.txt` + `.md` versions of key docs (helps agentic/dev-tool contexts; no effect on Google; unproven elsewhere). Astro makes `.md` trivial. *(2026-12: root and per-locale `llms.txt` routes exist in `apps/landing/src/pages`; `.md` page versions do not.)*
9. **[ ] Off-site mentions**: pursue mentions in comparison posts, listicles, YouTube reviews, Reddit threads, and (if notable) Wikipedia — correlations with AI visibility are the strongest measured.
10. **[ ] Measure**: Search Console generative-AI report; GA4 custom channel group incl. `utm_source=chatgpt.com`; a sampled prompt-citation tracker (e.g., Brand Radar / Profound-class tool) for share-of-voice.
11. **[x] Re-verify quarterly** — crawler rosters, rendering behavior, and citation mixes are all still changing quarter to quarter. *(Done 2026-12 for #937, see the note at the top; next pass due 2027-03, when Google's `__usage_ai-training` support is expected.)*
12. **[x] robots.txt, new 2026-12: name `Meta-ExternalFetcher`** in the named AI-assistant group. The file already names the other vendors' user-initiated fetchers (`ChatGPT-User`, `Claude-User`, `Perplexity-User`), and Meta now documents this one. It "may bypass robots.txt", so naming it is mainly for consistency and so a future broad block doesn't catch it. Not covered by PR #938. *(Done in #946, with `Applebot-Extended`, `MistralAI-User`, `DuckAssistBot`, `Google-CloudVertexBot`, `Amazonbot`, `Amzn-SearchBot`, `xAI-Grok` and `TikTokSpider`, all allowed, in `apps/landing/public/robots.txt` and `apps/docs/lib/aiCrawlers.ts`.)*
13. **[x] robots.txt, new 2026-12: decide on the aipref training signal** (`User-Agent: __usage_ai-training`). Anthropic honors it today and Google from early 2027. Our robots.txt allows `ClaudeBot` explicitly, which takes priority for Anthropic, and the draft says `User-Agent: *` groups don't count as the signal. So the current file expresses no training preference, which matches the explicit training allows. Add a group only if the project wants to state a preference for vendors whose training bots it doesn't name. *(Decided in #946: no group yet. Training bots are allowed by name, so the signal would change nothing for Anthropic. The decision is written in both robots files. Re-check in Q1 2027, when Google's support is due.)*
14. **[ ] Bot protection, new 2026-12 (not robots.txt):** make sure the hosting/firewall layer doesn't block the agentic browsers (`Claude-Agent`, verified by IP list; ChatGPT cloud browser, verified by Web Bot Auth, which Vercel verifies automatically per OpenAI). They follow firewall rules, not robots.txt, and blocking them stops users from completing tasks on the site through Claude or ChatGPT. *(#946 notes this in both robots files; the Vercel firewall settings can't be checked from the repo, so this stays open.)*

---

## 9. Source index

Primary/official:
- OpenAI crawler overview — https://developers.openai.com/api/docs/bots
- OpenAI Publishers & Developers FAQ (utm_source=chatgpt.com) — https://help.openai.com/en/articles/12627856
- OpenAI: cloud-browser access / Web Bot Auth (added 2026-12) — https://developers.openai.com/commerce/agent-access
- Anthropic: crawlers & blocking (ClaudeBot / Claude-User / Claude-SearchBot; aipref signal) — https://support.claude.com/en/articles/8896518
- Anthropic: hosted browsers / Claude-Agent (added 2026-12) — https://support.claude.com/en/articles/18234133
- IETF: Training Preference Signal draft (`__usage_ai-training`, Oct 2026) — https://www.ietf.org/archive/id/draft-kelley-aipref-training-preference-signal-00.html ; aipref WG — https://datatracker.ietf.org/wg/aipref/about/
- Google: Google-Extended — https://developers.google.com/crawling/docs/google-extended
- Google: AI features and your website — https://developers.google.com/search/docs/appearance/ai-features
- Google: Optimizing for generative AI features (mythbusting) — https://developers.google.com/search/docs/fundamentals/ai-optimization-guide
- Perplexity crawlers — https://docs.perplexity.ai/docs/resources/perplexity-crawlers
- Meta web crawlers — https://developers.facebook.com/documentation/sharing/webmasters/web-crawlers
- Cloudflare: AI Crawl Control — https://blog.cloudflare.com/introducing-ai-crawl-control/ ; pay per crawl — https://blog.cloudflare.com/introducing-pay-per-crawl/ ; crawl:refer ratios — https://blog.cloudflare.com/ai-search-crawl-refer-ratio-on-radar/ ; crawl-to-click gap (Aug 2025) — https://blog.cloudflare.com/crawlers-click-ai-bots-training/ ; 2025 Year in Review — https://blog.cloudflare.com/radar-2025-year-in-review/ ; Content Independence Day one year on (Jul 2026) — https://blog.cloudflare.com/agentic-internet-bot-report/
- llms.txt proposal v2.1 — https://llmstxt.org/

Research/studies:
- Aggarwal et al., GEO: Generative Engine Optimization, KDD '24 — https://arxiv.org/abs/2311.09735 (code: https://generative-engines.com/GEO/)
- Vercel/MERJ, "The rise of the AI crawler" — https://vercel.com/blog/the-rise-of-the-ai-crawler ; "How AI is changing SEO" — https://vercel.com/i/how-ai-is-changing-seo
- Ahrefs, 75k-brand visibility correlations — https://ahrefs.com/blog/ai-brand-visibility-correlations/
- Ahrefs, AI Overviews reduce clicks (34.5% → 58%) — https://ahrefs.com/blog/ai-overviews-reduce-clicks/ , https://ahrefs.com/blog/ai-overviews-reduce-clicks-update/
- Ahrefs, schema/AI-citation test (1,885 pages) — https://ahrefs.com/blog/schema-ai-citations/
- Ahrefs, AI search traffic by page type — https://ahrefs.com/blog/ai-search-traffic-by-page-type-ahrefs/
- Seer Interactive, AIO impact on Google CTR (2025 & 2026 updates) — https://www.seerinteractive.com/insights/aio-impact-on-google-ctr-2026-update ; https://www.seerinteractive.com/insights/aio-impact-on-google-ctr-september-2025-update ; SEL coverage — https://searchengineland.com/google-ai-overviews-drive-drop-organic-paid-ctr-464212
- Profound, AI platform citation patterns (680M citations) — https://www.tryprofound.com/blog/ai-platform-citation-patterns ; How ChatGPT sources the web (700K conversations) — https://www.tryprofound.com/blog/chatgpt-citation-sources
- Semrush, most-cited domains in AI, 3-month study (Nov 2025) — https://www.semrush.com/blog/most-cited-domains-ai/
- Meltwater, AI Search Visibility Report (May 2026 data, 8M+ citations) — https://www.meltwater.com/en/blog/ai-search-visibility-report-june-2026
- Seomator, crawl-to-refer ratio monthly report (third-party reading of Cloudflare Radar) — https://seomator.com/blog/crawl-to-refer-ratio-ai-crawlers-llm-bots
- Semrush, AI Overviews study (10M+ keywords) — https://www.semrush.com/blog/semrush-ai-overviews-study/ ; AI Visibility Index methodology — https://ai-visibility-index.semrush.com/methodology
- Pew Research Center, AI Overviews & click behavior (Jul 2025) — via secondary summaries; n=68,879
- Skeptical/secondary analyses: https://sandboxseo.com/generative-engine-optimization-experiment/ , https://www.layer3labs.io/guides/llms-txt-explained , https://thegeolab.net/faq-retrieval-experiment/ , https://www.searchviu.com/en/guides/ai-crawlers-javascript-rendering/
