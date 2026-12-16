# AI referral measurement

How to see the traffic that AI answers send to wonder.money, from four sources: Google's own AI
features (Search Console), clicks from AI assistants (PostHog, and GA4 where it runs), citations in
answers that send no click (a sampled tracker), and Bing's own AI citations (Bing Webmaster
Tools, which also takes the site's IndexNow pings). Do each step once to set it up, then read the
numbers once a month.

## 1. Search Console: AI Overviews and AI Mode

1. Open the `wonder.money` domain property, then **Performance → Generative AI (Search)**
   ([Google's help page](https://support.google.com/webmasters/answer/16984139)). It counts
   **impressions only**, from AI Overviews and AI Mode, by page, country, device and date. A
   property with too few AI impressions has no report yet.
2. Clicks from those features are not reported separately. They are counted in the main
   **Performance → Search results** report under the **Web** search type, mixed in with other
   organic clicks, and no search appearance filter isolates them.
3. **Baseline:** export the last 3 months by page (Export → CSV), and file it with the month's
   numbers. Each month after, compare AI impressions per page with the Web report's impressions
   and clicks for the same page: AI impressions rising while clicks stay flat is the usual pattern.

## 2. Clicks from AI assistants

**PostHog first.** The site already classes every visit, and `ai_assistant` is one of the
classes (`apps/landing/src/lib/referrerClass.ts`, explained in
[`landing-attribution.md`](landing-attribution.md#signups-from-ai-assistants)). The **Signups by
referrer class** tile on the Product analytics dashboard
([`analytics/referrer-class.sql`](analytics/referrer-class.sql)) gives entrances, signups and
activations from AI assistants. It already reads `utm_source=chatgpt.com` before the referrer.

**GA4, for the visitors who allow it.** Google Tag Manager, and so GA4, loads only for visitors
who turn **Advertising** on (`apps/landing/src/lib/gtm.ts`), so GA4 sees a small, consented
subset. Use it to compare with Google's other reports, never as the count.

1. GA4 **Admin → Data display → Channel groups → Create new channel group**, starting from a
   copy of the default group. Call it `Default + AI`.
2. **Add new channel** `AI assistants`, condition **Source** · **matches regex**:

   ```text
   .*(chatgpt\.com|chat\.openai\.com|perplexity\.ai|claude\.ai|gemini\.google\.com|copilot\.microsoft\.com|bing\.com/chat|grok\.com|meta\.ai).*
   ```

   GA4 regex conditions match the whole value, hence the `.*` on both sides.
3. **Drag `AI assistants` above `Referral`** (and above `Organic Search` and `Unassigned`): GA4
   puts a session in the first channel that matches. Save. The group also applies to past data.
4. **`utm_source=chatgpt.com`.** ChatGPT appends it to links in its answers. A UTM source wins
   over the referrer, and with no `utm_medium` the default group files the visit as
   `Unassigned`. The rule above tests **Source** alone, so these visits land in `AI assistants`
   whatever their medium; don't add a medium condition.
5. Read it in **Reports → Acquisition → Traffic acquisition**, primary dimension set to the new
   channel group.

**What neither can see.** A link opened from an assistant's native app, or a URL copied out of
an answer and pasted, usually arrives with no referrer and no UTM: it is **Direct**, and can't be
attributed to the assistant by construction. Read the AI numbers as a floor.

**Source lists.** `bing.com/chat` only matches a full referrer URL, so in GA4 (whose Source is a
hostname) Copilot in Bing lands in Organic Search, as `bing.com` does in PostHog's `search` class.
PostHog's AI list has no `grok.com` or `meta.ai` yet: add them in `referrerClass.ts`, with a test
case, when they show up among the `other` referrers.

## 3. Citations without a click

Most AI answers that mention WonderMoney send no visit. For share of voice, use **one** sampled
prompt-citation tracker (Ahrefs Brand Radar, or a Profound-class tool): give it a fixed set of
prompts ("best free budgeting app Portugal", "self-hosted personal finance", the tools' own
questions) and the competitors to compare with, and record the citation share monthly.

These are proprietary panels: they sample prompts they choose, through interfaces they scrape, so
read the trend, not the absolute number. Google says no third-party tool sees its internal
systems, so for AI Overviews and AI Mode, Search Console (step 1) is the source of record.

The third-party posts, videos, threads and directories to earn mentions in, and the prompts
already sampled against them, are in [`geo-offsite-targets.md`](geo-offsite-targets.md). Re-sample
those prompts after each placement lands.

## 4. Bing Webmaster Tools and IndexNow

Bing's index grounds Copilot and Bing's AI answers, and ChatGPT Search draws on it too, so Bing
is the second index to keep current after Google's.

**AI Performance report.** In Bing Webmaster Tools, **AI Performance** is Bing's first-party view of
the site in AI answers: **Total Citations** (how often a page was cited), **Grounding Queries**
(the phrases the AI searched to find what it cited, each mapped to the pages it cited) and the
**opportunity** queries where other sites are cited and ours is not (the Topics and Citation Share
views, in preview in 2026). It covers Copilot and Bing's AI summaries only, not ChatGPT, and has
no clicks: read it next to step 2's referrals. File the grounding queries for the tool pages with
the month's numbers and add the new ones to the tracker's prompts (step 3).

**IndexNow.** Retrieval-based answers favour recent pages (industry studies put the freshness
half-life of what AI answers cite at about a year), while the tool pages' data changes daily to
monthly. After each production build of the landing site and of the docs site, the site's
`scripts/indexnow-submit.mjs` compares the new sitemap with the live one and sends the URLs added,
removed or with a new `lastmod` to `api.indexnow.org`, which shares them with Bing, Yandex,
Seznam, Naver and the other IndexNow engines. Both sites run the same step, from
`packages/indexnow`. A failure only logs a warning in the Vercel build log: it never fails the
deploy. Look for the `IndexNow:` line there.

What re-dates a page differs by site. On the landing site, `apps/landing/src/lib/sitemap.ts` dates
the data-snapshot tool pages. On the docs site, a page's `lastmod` is the date its source last
changed, from the committed manifest `apps/docs/content/lastmod.json`, so a deploy submits the
pages it changed and nothing else. After editing docs pages, run
`pnpm --filter @wondermoney/docs lastmod` and commit the manifest; the docs lint fails while it is
stale.

**One-time setup (a maintainer, in Bing Webmaster Tools and Vercel).**

1. **Verify both sites.** At [bing.com/webmasters](https://www.bing.com/webmasters), **Import**
   from Google Search Console verifies `wonder.money` and `docs.wonder.money` with no code; Bing
   rechecks through that link, so keep the Search Console access granted. Otherwise choose
   **Add site**, then the **HTML Meta Tag** method, and copy the `content` value of the
   `msvalidate.01` tag it shows. Set it as `BING_SITE_VERIFICATION` (Production) in the Vercel
   projects of the landing site and of the docs site, redeploy each, then click **Verify**. The
   value is not a secret, but it stays in Vercel, out of the repository. With the variable unset
   no tag is printed.
2. **Submit the sitemaps** in each site: `https://wonder.money/sitemap-index.xml` and
   `https://docs.wonder.money/sitemap.xml`.
3. **Create the IndexNow key.** Any 8 to 128 letters, digits or dashes; a UUID will do:
   `uuidgen | tr 'A-Z' 'a-z'`. Set it as `INDEXNOW_KEY` (Production) in the landing project and
   in the docs project in Vercel; one key can serve both sites. Each site serves it at
   `/indexnow-key.txt` (`https://wonder.money/indexnow-key.txt`,
   `https://docs.wonder.money/indexnow-key.txt`), read when requested, and answers 404 while it is
   unset. That file is how the engines check that a submission came from us; to replace a key, set
   a new value, the same way.
4. **Redeploy each site twice.** The first deploy publishes the key and submits nothing, since the
   live site did not serve it yet (the build log says so); every deploy after it submits. Check
   that the site's `/indexnow-key.txt` answers the key, and after the second deploy that the log
   shows `IndexNow: submitted` or `no URL changed`. Bing Webmaster Tools lists the received URLs
   under **IndexNow**.

`INDEXNOW_SUBMIT=0` in the build environment switches the step off, and `=1` runs it outside
production builds. After a local `pnpm build` in `apps/landing` or `apps/docs`,
`INDEXNOW_SUBMIT=1 INDEXNOW_KEY=<the key> node scripts/indexnow-submit.mjs --dry-run` lists what
the step would submit and posts nothing.
