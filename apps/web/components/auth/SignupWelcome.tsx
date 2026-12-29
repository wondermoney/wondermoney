import { ArrowRight } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/Link";
import { cn } from "@/lib/utils";
import { getAmountClassName } from "@/lib/utils/formatCurrency";
import { useFormatCurrency } from "@/lib/utils/useFormatCurrency";
import { useHydrated } from "@/lib/utils/useHydrated";

import { SecurityDetails } from "./SecurityDetails";
import { SignupJourneyFooter, SignupJourneyHeading } from "./SignupJourney";

const trend =
  "M0 81 L22 76 L44 79 L64 65 L83 69 L102 56 L122 61 L144 48 L165 53 L184 44 L214 34 L232 43 L256 29 L280 34 L298 28 L320 12 L340 16 L352 5";

function ExampleBalance() {
  const t = useTranslations();
  const balance = useFormatCurrency();
  const everyday = 1280;
  const portfolio = 1250;
  return (
    <div className="bg-primary/10 mb-4 flex flex-1 items-center rounded-xl p-4 max-lg:order-first lg:order-0 lg:mt-4 lg:mb-0 lg:flex-none lg:bg-transparent lg:p-0">
      <div className="bg-card w-full rounded-xl border p-4 lg:p-6">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-sm font-medium">{t("net-worth")}</span>
          <span className="bg-muted text-muted-foreground rounded-md border px-2 py-1 text-xs">
            {t("signupJourney.example")}
          </span>
        </div>
        <p
          className={cn(
            getAmountClassName(),
            "text-3xl font-semibold tracking-tight lg:text-4xl",
          )}
        >
          {balance(everyday + portfolio)}
        </p>
        <svg
          viewBox="-4 0 360 100"
          className="text-primary mx-auto my-4 w-full max-w-[360px]"
          aria-hidden
        >
          <path
            d="M0 16 H352 M0 50 H352 M0 84 H352"
            className="stroke-border"
          />
          <path d={`${trend} V100 H0 Z`} className="fill-primary/10" />
          <path
            d={trend}
            fill="none"
            stroke="currentColor"
            strokeWidth="3"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          <circle cx="352" cy="5" r="4" fill="currentColor" />
        </svg>
        <dl className="grid grid-cols-2 gap-3">
          {(
            [
              [t("signupJourney.everyday"), everyday],
              [t("portfolio"), portfolio],
            ] as const
          ).map(([name, value]) => (
            <div key={name}>
              <dt className="text-muted-foreground text-xs">{name}</dt>
              <dd
                className={cn(
                  getAmountClassName(),
                  "mt-1 text-sm font-medium lg:text-base",
                )}
              >
                {balance(value)}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}

export function SignupWelcome({
  loginHref,
  onStart,
}: {
  loginHref: string;
  onStart: () => void;
}) {
  const t = useTranslations("signupJourney");
  const hydrated = useHydrated();
  return (
    <>
      <SignupJourneyHeading
        title={t("welcomeTitle")}
        description={t("welcomeDescription")}
      />
      <ExampleBalance />
      <SecurityDetails welcome className="mt-3 lg:self-center" />
      <SignupJourneyFooter className="lg:mt-4">
        <Button
          data-testid={hydrated ? "signup-start" : undefined}
          className="lg:order-last"
          disabled={!hydrated}
          onClick={onStart}
        >
          <ArrowRight aria-hidden />
          {t("start")}
        </Button>
        <Button asChild variant="link" className="px-0">
          <Link href={loginHref}>{t("haveAccount")}</Link>
        </Button>
      </SignupJourneyFooter>
    </>
  );
}
