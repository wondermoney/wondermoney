"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { GoogleReCaptchaProvider } from "react-google-recaptcha-v3";

import { getDocumentNonce } from "@/lib/security/document-nonce";
import { env } from "@/lib/utils/env";
import { canBypassRecaptchaForE2E } from "@/lib/utils/recaptcha-e2e-bypass";

const RecaptchaReloadContext = createContext<() => void>(() => {});

/**
 * Loads the reCAPTCHA script again, for a retry after it failed to load (a dropped connection, a
 * blocker since turned off). Outside the provider, or with no site key, it does nothing.
 */
export function useRecaptchaReload() {
  return useContext(RecaptchaReloadContext);
}

/** The id the library gives the script tag: its default first, a new one for each reload. */
export function recaptchaScriptId(attempt: number) {
  return attempt === 0 ? "google-recaptcha-v3" : `google-recaptcha-v3-${attempt}`;
}

type ScriptState = "failed" | "loaded" | "loading";

/** The script tag of the current attempt, and how far it got. */
interface TrackedScript {
  element: HTMLScriptElement | null;
  state: ScriptState;
}

export function ReCaptchaProvider({ children }: { children: React.ReactNode }) {
  const siteKey = env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY;
  const bypassRecaptcha = canBypassRecaptchaForE2E({
    appUrl: env.NEXT_PUBLIC_APP_URL,
    bypassFlag: env.NEXT_PUBLIC_E2E_BYPASS_RECAPTCHA,
    vercelEnv: env.NEXT_PUBLIC_VERCEL_ENV,
  });
  const active = Boolean(siteKey) && !bypassRecaptcha;
  const [attempt, setAttempt] = useState(0);
  const script = useRef<TrackedScript>({ element: null, state: "loading" });

  // The library adds the tag in its own effect, which runs before this one (a child's effects
  // run first), so the tag of this attempt is in the page here. Its load and error are followed
  // only while it is the current tag.
  useEffect(() => {
    if (!active) return;
    const element = document.getElementById(recaptchaScriptId(attempt));
    if (!(element instanceof HTMLScriptElement)) {
      script.current = { element: null, state: "failed" };
      return;
    }
    const loaded = typeof (globalThis as { grecaptcha?: { execute?: unknown } }).grecaptcha
      ?.execute === "function";
    script.current = { element, state: loaded ? "loaded" : "loading" };
    const settle = (state: ScriptState) => () => {
      if (script.current.element === element) script.current = { element, state };
    };
    const onLoad = settle("loaded");
    const onError = settle("failed");
    element.addEventListener("load", onLoad);
    element.addEventListener("error", onError);
    return () => {
      element.removeEventListener("load", onLoad);
      element.removeEventListener("error", onError);
    };
  }, [active, attempt]);

  // Idempotent: a tag still downloading is left to finish (a slow script is not a failed one), so
  // there is never a second tag on its way. A tag that failed, or one that loaded but never became
  // ready (its follow-up script from gstatic.com blocked or dropped), is replaced. The replaced
  // tag's load handler is cleared first, so a late answer from it cannot reach the library, and
  // its own events no longer count (`settle` checks the tag is the current one).
  const reload = useCallback(() => {
    const { element, state } = script.current;
    if (state === "loading") return;
    if (element) element.onload = null;
    script.current = { element: null, state: "loading" };
    setAttempt((current) => current + 1);
  }, []);

  if (!active || !siteKey) {
    return <>{children}</>;
  }

  return (
    <RecaptchaReloadContext value={reload}>
      <GoogleReCaptchaProvider
        reCaptchaKey={siteKey}
        scriptProps={{
          async: true,
          defer: true,
          appendTo: "head",
          // A new id makes the provider remove the old tag and add a new one, without remounting
          // the form below it.
          id: recaptchaScriptId(attempt),
          // reCAPTCHA hands it on to the scripts it loads (lib/security/content-security-policy.ts).
          nonce: getDocumentNonce(),
        }}
      >
        {children}
      </GoogleReCaptchaProvider>
    </RecaptchaReloadContext>
  );
}
