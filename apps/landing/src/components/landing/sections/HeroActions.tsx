import DemoButton, { type DemoPosition } from "@/components/shared/DemoButton";
import { Button } from "@/components/ui/button";
import { appSignupUrl } from "@/lib/appLinks";
import { getPageType, pushGtmEvent } from "@/lib/gtm";
import type { Lang } from "@/lib/i18nLocale";
import { ReactTranslationsProvider, useTranslations } from "@/lib/reactTranslations";
import { cn } from "@/lib/utils";

type Props = {
  locale: Lang;
  demoPosition: DemoPosition;
  /** `center` under a centred hero title (the product pages). */
  align?: "start" | "center";
};

/** The actions of a feature, product or comparison hero: sign-up, the demo beside it, and the offer's line. */
export default function HeroActions({ locale, ...props }: Props) {
  return (
    <ReactTranslationsProvider locale={locale}>
      <HeroActionsContent {...props} />
    </ReactTranslationsProvider>
  );
}

function HeroActionsContent({ demoPosition, align = "start" }: Omit<Props, "locale">) {
  const { t, locale } = useTranslations();
  const centered = align === "center";

  return (
    <div className={cn("mt-8 flex flex-col gap-3", centered ? "items-center" : "items-start")}>
      {/* On a phone the pair fills the width, so two rows of long labels stay the same size. */}
      <div data-hero-actions className={cn("flex flex-wrap gap-3 max-sm:w-full max-sm:*:grow", centered && "justify-center")}>
        <Button asChild size="lg" className="px-6">
          <a
            href={appSignupUrl(locale)}
            onClick={() => pushGtmEvent({ event: "cta_click", cta_position: "hero", page_type: getPageType() })}
          >
            {t("lp.shared.ctaPrimary")}
          </a>
        </Button>
        <DemoButton position={demoPosition} className="px-6" />
      </div>
      <p className="text-sm text-muted-foreground">{t("lp.shared.trialNote")}</p>
    </div>
  );
}
