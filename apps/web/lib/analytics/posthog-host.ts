/**
 * wonder.money's reverse proxy to PostHog's EU cloud (`apps/posthog-proxy`), so blockers that
 * match posthog.com do not drop the hosted app's events.
 */
export const POSTHOG_PROXY_HOST = "https://e.wonder.money";

/** Where a self-hosted instance with its own PostHog key sends: straight to PostHog's EU cloud. */
export const POSTHOG_DIRECT_HOST = "https://eu.posthog.com";

export const POSTHOG_UI_HOST = "https://eu.posthog.com";

/**
 * The PostHog address for the app served at `hostname`. Only wonder.money's own app goes through
 * its proxy, so a self-hosted instance's events never pass through wonder.money.
 */
export function posthogApiHost(hostname: string): string {
  const host = hostname.toLowerCase();
  return host === "wonder.money" || host.endsWith(".wonder.money")
    ? POSTHOG_PROXY_HOST
    : POSTHOG_DIRECT_HOST;
}
