import BackgroundPattern from "./BackgroundPattern";
import { Button } from "../ui/button";
import HeroMosaic from "./previews/HeroMosaic";
import { useTranslations } from "@/lib/reactTranslations";
import type { Lang } from "@/lib/i18nLocale";
import { ReactTranslationsProvider } from "@/lib/reactTranslations";
import { appDemoUrl, appSignupUrl } from "@/lib/appLinks";
import { pushGtmEvent, getPageType } from "@/lib/gtm";
import type { ReactNode } from "react";

// `children` is the plain answer to "what is WonderMoney" (HomeAnswer.astro),
// passed in by HomePage.astro as static HTML so it is in the prerendered page.
export default function Hero({ locale, children }: { locale: Lang; children?: ReactNode }) {
  return (
    <ReactTranslationsProvider locale={locale}>
      <HeroContent>{children}</HeroContent>
    </ReactTranslationsProvider>
  );
}

// The headline, its line, the answer and the action on five columns, the net
// worth card on seven; all of it inside the first screen at 1280 x 800.
function HeroContent({ children }: { children?: ReactNode }) {
  const { t, locale } = useTranslations();
  const ctaUrl = appSignupUrl(locale);

  return (
    <section className="relative isolate bg-background">
      <BackgroundPattern pattern="grid" fade="top" />
      <div className="mx-auto grid max-w-7xl items-center gap-12 px-6 py-16 lg:grid-cols-12 lg:gap-10 lg:px-8 lg:py-24">
        <div className="min-w-0 lg:col-span-5">
          <h1 className="text-[clamp(2.5rem,3.6vw+0.75rem,4.25rem)] font-semibold leading-[1.04] tracking-[-0.03em] text-foreground [text-wrap:balance]">
            {t("homepage.hero.newHeadline")}
          </h1>
          <p className="mt-6 max-w-md text-lg leading-8 text-muted-foreground">
            {t("homepage.hero.newSubheadline")}
          </p>
          {children}
          <div className="mt-8 flex flex-col items-start gap-3">
            <div className="flex flex-wrap gap-3">
              <Button asChild size="lg" className="px-6">
                <a
                  href={ctaUrl}
                  onClick={() =>
                    pushGtmEvent({
                      event: "cta_click",
                      cta_position: "homepage_hero",
                      page_type: getPageType(),
                    })
                  }
                >
                  {t("homepage.hero.newCta")}
                </a>
              </Button>
              <Button asChild size="lg" variant="secondary" className="px-6">
                <a
                  href={appDemoUrl(locale)}
                  onClick={() =>
                    pushGtmEvent({
                      event: "demo_cta_click",
                      cta_position: "homepage_hero",
                      page_type: getPageType(),
                    })
                  }
                >
                  {t("global.demoCta")}
                </a>
              </Button>
            </div>
            <p className="text-sm text-muted-foreground">
              {t("global.mainCtaMicrocopy")}
            </p>
          </div>
        </div>
        <div className="min-w-0 lg:col-span-7">
          <HeroMosaic />
        </div>
      </div>
    </section>
  );
}
