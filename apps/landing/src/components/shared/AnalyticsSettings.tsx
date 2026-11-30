import { useEffect, useRef, useState } from "react";

import { SlidersHorizontal, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConsentToggle } from "@/components/shared/ConsentToggle";
import type { Lang } from "@/lib/i18nLocale";
import { LAYER } from "@/lib/layers";
import { getTranslations } from "@/lib/translations";
import {
  createConsentDecision,
  publishConsentDecision,
  readConsentDecision,
  writeConsentDecision,
  type ConsentSelection,
} from "@/lib/consent";
import {
  readConsentPreviewState,
  type ConsentPreviewState,
} from "@/lib/consentPreview";
import { applyTrackingConsent } from "@/lib/gtm";
import { applyPostHogConsent } from "@/lib/posthog";

/** The fragment that opens the panel, on any page: `https://wonder.money/<lang>#analytics-settings`. */
export const ANALYTICS_SETTINGS_HASH = "#analytics-settings";

type PanelState = "closed" | ConsentPreviewState;

/** A link or button that opens the panel: `href="#analytics-settings"` or `data-analytics-settings`. */
function openerOf(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  return target.closest<HTMLElement>(
    `a[href$="${ANALYTICS_SETTINGS_HASH}"], [data-analytics-settings]`,
  );
}

/**
 * The site's analytics settings. Analytics (PostHog) is on and Advertising (Google Tag Manager)
 * off until the visitor changes them here (`consent.ts`); Advertising needs Analytics on. There is
 * no banner, so nothing shows on a visit until the visitor asks for the panel: the footer's
 * "Analytics settings" link, any other link to `#analytics-settings`, or that fragment in the
 * address on load. The privacy policy on docs.wonder.money links here as
 * `https://wonder.money/<en|pt|es>#analytics-settings`.
 *
 * Mounted on every page (`Layout.astro`), it also applies the stored choices as the page loads.
 */
export function AnalyticsSettings({ locale }: Readonly<{ locale: Lang }>) {
  const t = getTranslations(locale);
  const [state, setState] = useState<PanelState>("closed");
  const [selection, setSelection] = useState<ConsentSelection>({
    analytics: true,
    ads: false,
  });
  const headingRef = useRef<HTMLHeadingElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const stored = readConsentDecision(window.localStorage);
    applyTrackingConsent(stored.purposes);
    applyPostHogConsent(stored.purposes);

    const open = (opener: HTMLElement | null) => {
      const current = readConsentDecision(window.localStorage).purposes;
      openerRef.current =
        opener ??
        (document.activeElement instanceof HTMLElement ? document.activeElement : null);
      setSelection({ analytics: current.analytics, ads: current.ads });
      setState("open");
    };

    const forced = readConsentPreviewState(window.location.search, import.meta.env.DEV);
    if (forced) {
      setSelection({ analytics: stored.purposes.analytics, ads: stored.purposes.ads });
      setState(forced);
    } else if (window.location.hash === ANALYTICS_SETTINGS_HASH) {
      open(null);
    }

    const onClick = (event: MouseEvent) => {
      const opener = openerOf(event.target);
      if (!opener) return;
      event.preventDefault();
      open(opener);
    };
    const onHashChange = () => {
      if (window.location.hash === ANALYTICS_SETTINGS_HASH) open(null);
    };
    document.addEventListener("click", onClick);
    window.addEventListener("hashchange", onHashChange);
    return () => {
      document.removeEventListener("click", onClick);
      window.removeEventListener("hashchange", onHashChange);
    };
  }, []);

  useEffect(() => {
    if (state === "open") headingRef.current?.focus();
  }, [state]);

  useEffect(() => {
    if (state === "closed") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [state]);

  function close(): void {
    setState("closed");
    // The fragment leaves the address, so the same link opens the panel again.
    if (window.location.hash === ANALYTICS_SETTINGS_HASH) {
      window.history.replaceState(
        window.history.state,
        "",
        window.location.pathname + window.location.search,
      );
    }
    const opener = openerRef.current;
    openerRef.current = null;
    requestAnimationFrame(() => opener?.focus());
  }

  function save(): void {
    const previous = readConsentDecision(window.localStorage);
    const next = createConsentDecision(selection);
    if (!writeConsentDecision(window.localStorage, next)) {
      setState("failure");
      return;
    }

    publishConsentDecision(window, previous, next);
    applyPostHogConsent(next.purposes);
    // Tags Google Tag Manager already ran cannot be unloaded: a reload leaves the page without them.
    if (previous.purposes.ads && !next.purposes.ads && window.dataLayer) {
      window.location.reload();
      return;
    }
    applyTrackingConsent(next.purposes);
    setState("saved");
  }

  if (state === "closed") return null;

  return (
    <section
      role="dialog"
      aria-modal="false"
      aria-labelledby="analytics-settings-title"
      className={`fixed ${LAYER.consent} right-4 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] max-h-[calc(100dvh-8rem)] w-[min(22rem,calc(100vw-2rem))] overflow-y-auto rounded-xl border border-border bg-card p-5 text-card-foreground shadow-lg md:right-6 md:bottom-6 md:w-96`}
    >
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-center gap-2">
          <SlidersHorizontal
            className="h-5 w-5 text-muted-foreground"
            aria-hidden="true"
          />
          <h2
            id="analytics-settings-title"
            ref={headingRef}
            tabIndex={-1}
            className="text-base font-semibold focus:outline-none"
          >
            {t("global.analyticsSettings.title")}
          </h2>
        </div>
        <Button
          variant="ghost"
          size="icon"
          className="min-h-11 min-w-11"
          aria-label={t("global.analyticsSettings.close")}
          onClick={close}
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </Button>
      </div>
      <p className="mt-3 text-sm leading-6 text-muted-foreground">
        {t("global.analyticsSettings.description")}
      </p>
      <div className="mt-4 space-y-3">
        <div className="rounded-md border border-border bg-muted p-3">
          <p className="text-sm font-medium">
            {t("global.analyticsSettings.necessaryTitle")}
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("global.analyticsSettings.necessaryDescription")}
          </p>
        </div>
        <ConsentToggle
          checked={selection.analytics}
          label={t("global.analyticsSettings.analyticsTitle")}
          description={t("global.analyticsSettings.analyticsDescription")}
          onChange={(analytics) => {
            // Advertising measurement goes with analytics.
            setSelection({ analytics, ads: analytics && selection.ads });
            if (state !== "open") setState("open");
          }}
        />
        <ConsentToggle
          checked={selection.analytics && selection.ads}
          disabled={!selection.analytics}
          label={t("global.analyticsSettings.adsTitle")}
          description={t("global.analyticsSettings.adsDescription")}
          onChange={(ads) => {
            setSelection({ ...selection, ads });
            if (state !== "open") setState("open");
          }}
        />
      </div>
      <a
        href="https://docs.wonder.money/about/privacy-policy"
        className="mt-4 inline-flex min-h-11 items-center text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
      >
        {t("global.analyticsSettings.privacyLink")}
      </a>
      {state === "failure" && (
        <p
          role="alert"
          className="mt-3 rounded-md border border-border bg-muted p-3 text-sm text-foreground"
        >
          {t("global.analyticsSettings.saveError")}
        </p>
      )}
      <p role="status" className="mt-3 text-sm text-muted-foreground empty:hidden">
        {state === "saved" ? t("global.analyticsSettings.saved") : ""}
      </p>
      <div className="mt-4 flex flex-col gap-2">
        <Button className="min-h-11" variant="outline" onClick={save}>
          {t(
            state === "failure"
              ? "global.analyticsSettings.tryAgain"
              : "global.analyticsSettings.save",
          )}
        </Button>
      </div>
    </section>
  );
}
