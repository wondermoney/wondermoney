/**
 * AI assistants' crawlers that robots.txt allows by name, so a broad block elsewhere never
 * catches them. Keep the same roster and decisions as the marketing site's
 * `apps/landing/public/robots.txt` (one app can't import the other).
 *
 * - Search indexes: OAI-SearchBot, Claude-SearchBot, PerplexityBot, Meta-WebIndexer (Meta AI
 *   citations), Amzn-SearchBot (Alexa, Rufus), DuckAssistBot (DuckDuckGo's DuckAssist), xAI-Grok,
 *   TikTokSpider.
 * - Fetches a user asks for: ChatGPT-User, Claude-User, Perplexity-User, MistralAI-User,
 *   Meta-ExternalFetcher.
 * - Training and grounding: GPTBot, ClaudeBot, Google-Extended, Applebot-Extended,
 *   Meta-ExternalAgent, Amazonbot, Bytespider, Google-CloudVertexBot (Vertex AI agents). Allowed on
 *   purpose: blocking them doesn't remove a site from answer engines, and the docs want to be known.
 *
 * No `__usage_ai-training` group (IETF aipref): Anthropic honours it, but the explicit ClaudeBot
 * rule takes priority; Google plans it for early 2027. Re-check in Q1 2027.
 * Agentic browsers (Claude-Agent, ChatGPT's cloud browser with Web Bot Auth) are not robots: they
 * follow the CDN/firewall rules, not robots.txt.
 */
export const AI_CRAWLERS = [
  'OAI-SearchBot',
  'ChatGPT-User',
  'GPTBot',
  'PerplexityBot',
  'Perplexity-User',
  'ClaudeBot',
  'Claude-User',
  'Claude-SearchBot',
  'Google-Extended',
  'Google-CloudVertexBot',
  'Applebot-Extended',
  'Meta-WebIndexer',
  'Meta-ExternalAgent',
  'Meta-ExternalFetcher',
  'MistralAI-User',
  'DuckAssistBot',
  'Amazonbot',
  'Amzn-SearchBot',
  'xAI-Grok',
  'TikTokSpider',
  'Bytespider',
] as const;
