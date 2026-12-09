import { ANALYTICS_EVENTS, createCatalogueCapture } from "@wondermoney/shared/analytics";

import { captureWhenReady } from "./capture-lifecycle";

/**
 * The one way web sends a product analytics event. It is typed by the event catalogue
 * (`@wondermoney/shared/analytics`, `packages/shared/lib/analytics/catalogue.ts`): only the
 * events whose surfaces include `web` can be named, each with exactly its properties. An event
 * that reaches it untyped and does not match is dropped. `capture-lifecycle` waits for account
 * consent and identity; `before_send` in AnalyticsInit rechecks consent and scrubs every event.
 *
 * A lint rule bans `posthog.capture` outside this folder (`eslint.config.mjs`). The names web
 * sent before the catalogue, and what replaced each, are in `docs/analytics-events.md`.
 */
export const track = createCatalogueCapture(
  ANALYTICS_EVENTS,
  "web",
  captureWhenReady,
  (event, problems) => {
    if (process.env.NODE_ENV !== "production") {
      console.warn(`Analytics event ${event} dropped: ${problems.join("; ")}`);
    }
  },
);
