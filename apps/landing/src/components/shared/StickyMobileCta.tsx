import { useTranslations } from "@/lib/reactTranslations";
import { Button } from "@/components/ui/button";
import { APP_LOGIN_URL, appSignupUrl } from "@/lib/appLinks";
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

  return (
    <div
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
