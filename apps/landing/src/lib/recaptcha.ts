import { useCallback, useRef } from "react";

// The reCAPTCHA script (and its api2/anchor frame, which sets a third-party
// cookie) must only load on pages where a form actually uses it — see #965.
// The loader below is therefore never called at module scope or on mount: a
// form calls `loadRecaptchaScript` when the visitor first interacts with it.

const RECAPTCHA_SCRIPT_ID = "grecaptcha-script";

// This is a reCAPTCHA *site* key, not a secret credential: it is public by
// design and is rendered into the HTML of every built page (same pattern as
// the committed default in posthog.ts). See https://developers.google.com/recaptcha.
export const RECAPTCHA_SITE_KEY = "6Lf30ZsqAAAAAHC-p0cVK1ZHQMk5626roh2_ViUo"; // gitleaks:allow

export function recaptchaScriptUrl(siteKey: string): string {
  return `https://www.google.com/recaptcha/api.js?render=${siteKey}`;
}

type Grecaptcha = {
  ready: (callback: () => void) => void;
  execute: (siteKey: string, options: { action: string }) => Promise<string>;
};

declare global {
  interface Window {
    grecaptcha?: Grecaptcha;
  }
}

let loadPromise: Promise<Grecaptcha> | null = null;

export function loadGoogleReCaptcha(siteKey: string): Promise<Grecaptcha> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("reCAPTCHA is only available in the browser"));
  }

  const existing = window.grecaptcha;
  if (existing) {
    return Promise.resolve(existing);
  }

  loadPromise ??= new Promise((resolve, reject) => {
    let script = document.getElementById(RECAPTCHA_SCRIPT_ID) as HTMLScriptElement | null;
    if (!script) {
      script = document.createElement("script");
      script.id = RECAPTCHA_SCRIPT_ID;
      script.async = true;
      script.type = "text/javascript";
      script.src = recaptchaScriptUrl(siteKey);
      document.getElementsByTagName("head")[0].appendChild(script);
    }

    script.addEventListener(
      "load",
      () => {
        const grecaptcha = window.grecaptcha;
        if (!grecaptcha) {
          reject(new Error("The reCAPTCHA client failed to initialise"));
          return;
        }
        grecaptcha.ready(() => {
          // Invisible badge, matching the previous hook's `hide: true`.
          const badge = document.querySelector<HTMLElement>(".grecaptcha-badge");
          if (badge) {
            badge.style.visibility = "hidden";
          }
          resolve(grecaptcha);
        });
      },
      { once: true },
    );
    script.addEventListener(
      "error",
      () => {
        // Allow a later attempt (e.g. after a submit retry) to reload.
        loadPromise = null;
        reject(new Error("Failed to load the reCAPTCHA script"));
      },
      { once: true },
    );
  });

  return loadPromise;
}

export function useLazyGoogleReCaptcha(siteKey: string) {
  const loadPromiseRef = useRef<Promise<Grecaptcha> | null>(null);

  const loadRecaptchaScript = useCallback(() => {
    loadPromiseRef.current ??= loadGoogleReCaptcha(siteKey);
    return loadPromiseRef.current;
  }, [siteKey]);

  const executeGoogleReCaptcha = useCallback(
    async (action: string): Promise<string> => {
      const grecaptcha = await loadRecaptchaScript();
      return grecaptcha.execute(siteKey, { action });
    },
    [loadRecaptchaScript, siteKey],
  );

  return { loadRecaptchaScript, executeGoogleReCaptcha };
}
