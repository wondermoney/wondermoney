import { Button } from "@/components/ui/button";
import { appDemoUrl } from "@/lib/appLinks";
import { getPageType, pushGtmEvent } from "@/lib/gtm";
import { useTranslations } from "@/lib/reactTranslations";

/**
 * Where on the site the demo is offered: the `cta_position` of `demo_cta_click`, one value per
 * place, so demo opens can be read against the sign-up clicks beside them
 * (`docs/landing-attribution.md` at the repository root).
 */
export type DemoPosition =
  | "homepage_hero"
  | "bottom_cta"
  | "feature_hero"
  | "product_hero"
  | "comparison_hero"
  | "roundup_banner"
  | "tool_banner";

type Props = {
  position: DemoPosition;
  size?: "default" | "lg";
  className?: string;
};

/**
 * "Try the demo": the quiet second action beside a sign-up button, never on its own and never the
 * primary. A tool page's landing source is added to the event as it is sent (`posthog.ts`).
 */
export default function DemoButton({ position, size = "lg", className }: Props) {
  const { t, locale } = useTranslations();

  return (
    <Button asChild size={size} variant="secondary" className={className}>
      <a
        href={appDemoUrl(locale)}
        onClick={() =>
          pushGtmEvent({
            event: "demo_cta_click",
            cta_position: position,
            page_type: getPageType(),
          })
        }
      >
        {t("global.demoCta")}
      </a>
    </Button>
  );
}
