import { getAnalyticsConsent, getGoogleTagsConsent } from "./consent";
import { track } from "./track";

/**
 * The signup funnel's steps, under the names Google Tag Manager's tags read from the
 * `dataLayer`. PostHog receives only the steps the server can't see, as catalogue events:
 * `signup_started`, `signup_submitted` (from `submitClicked`, with its method) and
 * `signup_failed`, unless analytics are off. A signup that succeeds is the server's `signup`. The
 * `dataLayer` gets them only where Google Tag Manager was turned on.
 */
export const SIGNUP_FUNNEL_EVENTS = {
  started: "signup_started",
  submitClicked: "signup_submit_clicked",
  submitFailed: "signup_submit_failed",
  submitSucceeded: "signup_submit_succeeded",
  completed: "signup_completed",
} as const;

/**
 * Query params the post-auth redirect adds on a real signup and
 * SignupCompletionTracker consumes. Stripped from any `?next=` destination
 * first, so a crafted link cannot fake a signup event.
 */
export const SIGNUP_COMPLETION_QUERY_PARAMS = [
  "signup_completed",
  "signup_method",
  "signup_source",
] as const;

export type SignupFunnelEventName =
  (typeof SIGNUP_FUNNEL_EVENTS)[keyof typeof SIGNUP_FUNNEL_EVENTS];

/** The ways the web signup page offers, as `signup_submitted` names them. */
const SIGNUP_SUBMIT_METHODS = ["email", "google", "oidc"] as const;
type SignupSubmitMethod = (typeof SIGNUP_SUBMIT_METHODS)[number];

function isSignupSubmitMethod(
  method: string | undefined,
): method is SignupSubmitMethod {
  return (SIGNUP_SUBMIT_METHODS as readonly (string | undefined)[]).includes(
    method,
  );
}

export type SignupFailureCategory =
  "app_callback" | "auth_provider" | "missing_user" | "recaptcha" | "unknown";

interface SignupFunnelProperties {
  failure_category?: SignupFailureCategory;
  from_demo?: boolean;
  locale?: string;
  method?: string;
  source?: string;
}

export function captureSignupFunnelEvent(
  eventName: SignupFunnelEventName,
  properties: SignupFunnelProperties = {},
) {
  if (!isSignupFunnelAnalyticsEnabled()) return;

  try {
    if (eventName === SIGNUP_FUNNEL_EVENTS.started) {
      if (properties.from_demo) track("signup_started", { from_demo: true });
      else track("signup_started");
    }
    if (
      eventName === SIGNUP_FUNNEL_EVENTS.submitClicked &&
      isSignupSubmitMethod(properties.method)
    ) {
      track("signup_submitted", { method: properties.method });
    }
    if (eventName === SIGNUP_FUNNEL_EVENTS.submitFailed) {
      track("signup_failed", {
        reason: properties.failure_category ?? "unknown",
      });
    }

    if (getGoogleTagsConsent() !== "granted") return;
    // The tag manager's `signup_submit_clicked` stays the email form's submit, as it was before
    // the provider buttons sent the step to PostHog, so its triggers keep counting the same thing.
    if (
      eventName === SIGNUP_FUNNEL_EVENTS.submitClicked &&
      (properties.method === "google" || properties.method === "oidc")
    ) {
      return;
    }
    window.dataLayer = window.dataLayer ?? [];
    window.dataLayer.push({ ...withoutUndefined(properties), event: eventName });
  } catch {
    // no-excuse-ok: catch -- analytics must never block authentication
  }
}

function withoutUndefined(properties: SignupFunnelProperties) {
  return Object.fromEntries(
    Object.entries(properties).filter(([, value]) => value !== undefined),
  );
}

function isSignupFunnelAnalyticsEnabled() {
  if (typeof window === "undefined") return false;
  if (getAnalyticsConsent() !== "granted") return false;
  return (
    process.env.NODE_ENV === "production" ||
    process.env.NEXT_PUBLIC_ENABLE_ANALYTICS === "1"
  );
}

export function getSignupFailureCategory(
  error: unknown,
): SignupFailureCategory {
  if (
    error === "app_callback" ||
    error === "auth_provider" ||
    error === "missing_user" ||
    error === "recaptcha"
  ) {
    return error;
  }

  if (error && typeof error === "object") {
    const code = "code" in error ? error.code : undefined;
    const status = "status" in error ? error.status : undefined;

    if (typeof code === "string" || typeof status === "number") {
      return "auth_provider";
    }

    return "app_callback";
  }

  return "unknown";
}
