import { z } from "zod";

export const CONSENT_STORAGE_KEY = "wondermoney.consent.v1";
export const CONSENT_CHANGE_EVENT = "wondermoney:consent-changed";

const ConsentDecisionSchema = z.strictObject({
  version: z.literal("consent.v1"),
  purposes: z.strictObject({
    necessary: z.literal(true),
    analytics: z.boolean(),
    ads: z.boolean(),
  }),
  decidedAt: z.number().int().nonnegative(),
});

export type ConsentDecision = z.infer<typeof ConsentDecisionSchema>;
export type ConsentSelection = Readonly<
  Pick<ConsentDecision["purposes"], "analytics" | "ads">
>;

/**
 * The site's choices before the visitor makes any (`decidedAt` 0): analytics (PostHog) on,
 * advertising (Google Tag Manager) off. There is no banner; the visitor changes either in the
 * analytics settings (`AnalyticsSettings.tsx`, opened from the footer or `#analytics-settings`),
 * and a stored choice, a refusal made before this default included, is always honoured.
 */
export function defaultConsentDecision(): ConsentDecision {
  return {
    version: "consent.v1",
    purposes: { necessary: true, analytics: true, ads: false },
    decidedAt: 0,
  };
}

/**
 * The choices when the browser's storage cannot be read: everything off, because a visitor's
 * "off" could not be remembered there either.
 */
export function unavailableStorageDecision(): ConsentDecision {
  return {
    version: "consent.v1",
    purposes: { necessary: true, analytics: false, ads: false },
    decidedAt: 0,
  };
}

export function createConsentDecision(
  selection: ConsentSelection,
  now: () => number = () => Math.floor(Date.now() / 1_000),
): ConsentDecision {
  return ConsentDecisionSchema.parse({
    version: "consent.v1",
    purposes: { necessary: true, ...selection },
    decidedAt: now(),
  });
}

export function parseConsentDecision(
  serialized: string | null,
): ConsentDecision {
  if (!serialized) return defaultConsentDecision();

  try {
    const parsed = ConsentDecisionSchema.safeParse(JSON.parse(serialized));
    return parsed.success ? parsed.data : defaultConsentDecision();
  } catch (error) {
    if (error instanceof SyntaxError) return defaultConsentDecision();
    throw error;
  }
}

/**
 * The analytics choice shared by the website and the docs site (`docs.wonder.money`), which share
 * PostHog's cookie on `.wonder.money` and so one visitor: a first-party cookie on `.wonder.money`
 * holding only `on` or `off` (host-only on any other host, such as a dev server or a preview).
 * The rule, the same on both sites (`apps/docs/lib/analytics.ts`): the cookie, when present, wins
 * over this site's stored choice; when it is absent, the stored choice decides; saving a choice
 * writes both. So turning analytics off on either site turns it off on both, and turning it back
 * on, on either, turns it back on on both. Advertising stays this site's alone.
 */
export const ANALYTICS_CHOICE_COOKIE = "wm_analytics";
const ANALYTICS_CHOICE_COOKIE_MAX_AGE = 365 * 24 * 60 * 60;
const SHARED_DOMAIN = "wonder.money";

type CookieDocument = Pick<Document, "cookie"> & { location?: Pick<Location, "hostname" | "protocol"> };

function defaultDocument(): CookieDocument | undefined {
  return typeof document === "undefined" ? undefined : document;
}

/** The shared analytics choice: `on`, `off`, or null when no site has saved one (or cookies are blocked). */
export function readAnalyticsChoiceCookie(doc: CookieDocument | undefined = defaultDocument()): "off" | "on" | null {
  try {
    for (const part of doc?.cookie.split(";") ?? []) {
      const [name, value] = part.trim().split("=");
      if (name === ANALYTICS_CHOICE_COOKIE && (value === "on" || value === "off")) return value;
    }
  } catch {
    // Blocked cookies hold no choice.
  }
  return null;
}

export function writeAnalyticsChoiceCookie(analytics: boolean, doc: CookieDocument | undefined = defaultDocument()): void {
  if (!doc) return;
  try {
    const host = doc.location?.hostname ?? "";
    const shared = host === SHARED_DOMAIN || host.endsWith(`.${SHARED_DOMAIN}`);
    const secure = doc.location?.protocol === "https:";
    doc.cookie = `${ANALYTICS_CHOICE_COOKIE}=${analytics ? "on" : "off"}; Path=/; Max-Age=${ANALYTICS_CHOICE_COOKIE_MAX_AGE}; SameSite=Lax${shared ? `; Domain=.${SHARED_DOMAIN}` : ""}${secure ? "; Secure" : ""}`;
  } catch {
    // Blocked cookies: the choice stays this site's.
  }
}

/** This site's stored choice, with the shared analytics cookie applied over it (see `ANALYTICS_CHOICE_COOKIE`). */
export function readConsentDecision(storage: Storage, doc: CookieDocument | undefined = defaultDocument()): ConsentDecision {
  let decision: ConsentDecision;
  try {
    decision = parseConsentDecision(storage.getItem(CONSENT_STORAGE_KEY));
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    decision = unavailableStorageDecision();
  }
  const shared = readAnalyticsChoiceCookie(doc);
  if (shared === null) return decision;
  return { ...decision, purposes: { ...decision.purposes, analytics: shared === "on" } };
}

/** Saves the choice in this site's storage and the analytics part in the shared cookie. */
export function writeConsentDecision(
  storage: Storage,
  decision: ConsentDecision,
  doc: CookieDocument | undefined = defaultDocument(),
): boolean {
  const parsed = ConsentDecisionSchema.safeParse(decision);
  if (!parsed.success) return false;
  writeAnalyticsChoiceCookie(parsed.data.purposes.analytics, doc);

  try {
    storage.setItem(CONSENT_STORAGE_KEY, JSON.stringify(parsed.data));
    return true;
  } catch (error) {
    if (error instanceof Error) return false;
    throw error;
  }
}

export function publishConsentDecision(
  target: EventTarget,
  previous: ConsentDecision,
  current: ConsentDecision,
): void {
  target.dispatchEvent(
    new CustomEvent(CONSENT_CHANGE_EVENT, {
      detail: { previous, current },
    }),
  );
}

export function subscribeToConsent(
  target: EventTarget,
  listener: (decision: ConsentDecision) => void,
): () => void {
  const handler = (event: Event) => {
    if (!(event instanceof CustomEvent)) return;
    // The detail also carries `previous` (publishConsentDecision); only `current` is read.
    const detail = z
      .object({ current: ConsentDecisionSchema })
      .safeParse(event.detail);
    if (detail.success) listener(detail.data.current);
  };

  target.addEventListener(CONSENT_CHANGE_EVENT, handler);
  return () => target.removeEventListener(CONSENT_CHANGE_EVENT, handler);
}
