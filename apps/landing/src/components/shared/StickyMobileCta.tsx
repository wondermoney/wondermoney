import { useEffect, useState } from "react";
import { useTranslations } from "@/lib/reactTranslations";
import { Button } from "@/components/ui/button";
import { APP_LOGIN_URL, appDemoUrl, appSignupUrl } from "@/lib/appLinks";
import { LAYER } from "@/lib/layers";
import { cn } from "@/lib/utils";
import { pushGtmEvent, getPageType } from "@/lib/gtm";
import type { Lang } from "@/lib/i18nLocale";
import { ReactTranslationsProvider } from "@/lib/reactTranslations";

export default function StickyMobileCta({ locale }: { locale: Lang }) {
  return (
    <ReactTranslationsProvider locale={locale}>
      <StickyMobileCtaContent />
    </ReactTranslationsProvider>
  );
}

function StickyMobileCtaContent() {
  const { t, locale } = useTranslations();
  const ctaUrl = appSignupUrl(locale);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const main = document.querySelector("main");
    // Guides and tools without hero buttons use the page title as their starting point.
    const start = main?.querySelector("[data-hero-actions]") ?? main?.querySelector("h1");
    if (!main || !start) return;

    const desktop = window.matchMedia("(min-width: 48rem)");
    const header = document.querySelector("[data-site-header]");
    const inlineActions = Array.from(
      main.querySelectorAll(`a[href^="${ctaUrl}"], a[href="${appDemoUrl(locale)}"]`),
    ).filter((link) => !start.contains(link));

    const update = () => {
      if (desktop.matches || window.scrollY <= 0) {
        setVisible(false);
        return;
      }

      const top = header?.getBoundingClientRect().bottom ?? 0;
      // The whole row must have passed the header. On short screens it may start below the fold.
      const pastStart = start.getBoundingClientRect().bottom <= top;
      const hasVisibleAction = inlineActions.some((link) => {
        const rect = link.getBoundingClientRect();
        return rect.bottom > top && rect.top < window.innerHeight;
      });
      setVisible(pastStart && !hasVisibleAction);
    };

    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(main);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      observer?.disconnect();
    };
  }, [ctaUrl, locale]);

  return (
    <div
      hidden={!visible}
      className={cn(
        "fixed inset-x-0 bottom-0 border-t border-border bg-background/95 px-4 py-3 backdrop-blur md:hidden print:hidden",
        LAYER.stickyCta,
      )}
    >
      <div className="mx-auto flex max-w-2xl items-center gap-3">
        {/* The longest label (French) and "Log in" do not fit side by side at 320px: the label wraps. */}
        <Button asChild size="lg" className="h-auto min-h-11 min-w-0 flex-1 whitespace-normal px-4 py-2 text-center">
          <a
            href={ctaUrl}
            onClick={() =>
              pushGtmEvent({
                event: "cta_click",
                cta_position: "sticky_mobile",
                page_type: getPageType(),
              })
            }
          >
            {t("global.mainCta")}
          </a>
        </Button>
        <a
          href={APP_LOGIN_URL}
          className="shrink-0 rounded-md border border-border px-3 py-2 text-sm font-semibold text-foreground hover:bg-accent"
        >
          {t("header.login")}
        </a>
      </div>
      <p className="mx-auto mt-1 max-w-2xl text-center text-xs text-muted-foreground">
        {t("global.mainCtaMicrocopy")}
      </p>
    </div>
  );
}
