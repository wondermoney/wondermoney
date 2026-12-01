# AI referral measurement

How to see the traffic that AI answers send to wonder.money, from three sources: Google's own AI
features (Search Console), clicks from AI assistants (PostHog, and GA4 where it runs), and
citations in answers that send no click (a sampled tracker). Do each step once to set it up, then
read the numbers once a month.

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
