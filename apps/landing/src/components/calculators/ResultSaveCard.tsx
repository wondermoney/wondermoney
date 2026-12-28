import { Bookmark } from "lucide-react";
import { Button } from "@/components/ui/button";
import { appCalculatorHandoffUrl, appSignupUrl } from "@/lib/appLinks";
import {
  buildHandoffAnalyticsPayload,
  serializeCalculatorHandoff,
  type CalculatorHandoffPayload,
  type CalculatorHandoffToolId,
} from "@/lib/calculatorHandoff";
import { getPageType, pushGtmEvent } from "@/lib/gtm";
import {
  LANDING_SOURCE_PARAM,
  LANDING_VISITOR_PARAM,
  consentedSignupAttribution,
  getLandingSource,
} from "@/lib/landingSource";
import { getPostHogVisitorId } from "@/lib/posthog";
import { REFERRER_CLASS_PARAM } from "@/lib/referrerClass";
import type { Lang } from "@/lib/i18nLocale";
import { formatMoney } from "@/lib/numberFormat";
import { useTranslations } from "@/lib/reactTranslations";
import { cn } from "@/lib/utils";

/** What WonderMoney does next for a tool whose figures stay on the page (`tools.resultCard.signup.*`). */
export const RESULT_CARD_TOPICS = [
  "default",
  "budget",
  "dividends",
  "electricity",
  "investments",
  "loans",
  "netWorth",
  "savings",
] as const;

export type ResultCardTopic = (typeof RESULT_CARD_TOPICS)[number];

/**
 * The other thing a named amount can be: the visitor's own tariff's cost, not a listed offer's, or the
 * whole rent, with no grant taken off.
 */
export type ResultCardVariant = "electricityOwn" | "rentWhole";

/** The line of each budget handoff that names its amount. */
const NAMED_BUDGET_LINES: Partial<Record<CalculatorHandoffToolId, string>> = {
  toolElectricityTariffComparison: "electricity",
  toolPorta65: "rentAfterGrant",
  toolEarlyRepayment: "loanLowerPayment",
  toolPersonalLoan: "loan",
};

interface Props {
  /**
   * The result to carry into the app (`lib/calculatorHandoff.ts`). With one, the card offers to save
   * it; without one, or when the builder returns null, it offers the topic and opens signup.
   */
  handoff?: CalculatorHandoffPayload | null;
  /** The line of a card with no handoff. */
  topic?: ResultCardTopic;
  /** The case the page is in, for a tool whose amount can be one of two things. */
  variant?: ResultCardVariant;
  className?: string;
}

/**
 * The signup attribution fields the form sends beside its payload, filled as it is submitted while
 * the visitor has analytics on, as a signup link would be (`landingSource.ts`). The app passes them
 * to its signup page when the visitor is signed out.
 */
const ATTRIBUTION_FIELDS = [LANDING_SOURCE_PARAM, REFERRER_CLASS_PARAM, LANDING_VISITOR_PARAM] as const;

function fillAttribution(form: HTMLFormElement): void {
  const attribution = consentedSignupAttribution(document, { visitorId: getPostHogVisitorId });
  const values: Record<(typeof ATTRIBUTION_FIELDS)[number], string | undefined> = {
    [LANDING_SOURCE_PARAM]: attribution.landingSource,
    [REFERRER_CLASS_PARAM]: attribution.referrerClass,
    [LANDING_VISITOR_PARAM]: attribution.visitorId,
  };
  for (const name of ATTRIBUTION_FIELDS) {
    const field = form.elements.namedItem(name);
    if (field instanceof HTMLInputElement) {
      field.value = values[name] ?? "";
      // An empty field is left out of the request.
      field.disabled = !field.value;
    }
  }
}

/** Metadata only: never amounts, tax figures or personal details. */
function trackHandoff(payload: CalculatorHandoffPayload): void {
  pushGtmEvent(buildHandoffAnalyticsPayload(payload, getPageType(), getLandingSource()));
}

function trackSignup(): void {
  pushGtmEvent({
    event: "cta_click",
    cta_position: "result",
    page_type: getPageType(),
    landing_source: getLandingSource(),
  });
}

/**
 * What the card saves. A refund arrives once, so its goal has a line of its own rather than one to
 * follow each month. A line names its amount where the page shows more than one it could be: the
 * compound interest calculator's nominal value and today's money, the electricity comparison's offers,
 * the rent before and after the Porta 65 grant, and a loan's payments. A budget's line also says whose
 * cost it is, so nobody takes it for a contract or a recommendation.
 */
function saveLine(
  handoff: CalculatorHandoffPayload,
  locale: Lang,
  variant: ResultCardVariant | undefined,
): [key: string, values?: Record<string, string>] {
  const line = (name: string) => `tools.resultCard.save.${name}`;
  if (handoff.target === "goal") {
    const { presetKey, targetAmount } = handoff.goal;
    if (presetKey === "investment_goal") return [line("investment"), { amount: formatMoney(locale, targetAmount) }];
    return [line(presetKey === "irs_refund" ? "refund" : "goal")];
  }
  const named = variant ?? NAMED_BUDGET_LINES[handoff.source];
  const [item] = handoff.items;
  if (!named || !item) return [line("budget")];
  return [line(named), { amount: formatMoney(locale, item.amount, { decimals: 2 }) }];
}

/** Full width on a phone, and clear of the sticky signup bar when focus scrolls it into view. */
const buttonClass = "w-full scroll-mb-32 sm:w-auto md:scroll-mb-4";

/**
 * The one card under a tool's result that leads into the app: a line and a button. Render it once
 * per page, only while the result is valid.
 *
 * A tool that passes a `handoff` carries its figures: the button submits an HTTP POST to the app, so
 * amounts never appear in a URL, the browser history or analytics, and it records
 * `calculator_handoff_started`. Any other tool's figures stay on the page, so its card says what
 * WonderMoney does next and never offers to save the result: the button is a link to signup, records
 * `cta_click` at `cta_position: "result"`, and the layout adds the signup attribution to it
 * (`landingSource.ts`).
 */
export default function ResultSaveCard({ handoff = null, topic = "default", variant, className }: Props) {
  const { t, locale } = useTranslations();

  return (
    <div
      data-result-card={handoff ? "handoff" : "signup"}
      className={cn(
        "flex flex-col gap-3 rounded-card bg-primary/10 p-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4 print:hidden",
        className,
      )}
    >
      <p className="flex min-w-0 items-start gap-2.5 text-sm font-medium leading-5 text-foreground">
        {handoff && <Bookmark aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />}
        {handoff ? t(...saveLine(handoff, locale, variant)) : t(`tools.resultCard.signup.${topic}`)}
      </p>
      {handoff ? (
        <form
          method="POST"
          action={appCalculatorHandoffUrl()}
          className="shrink-0"
          onSubmit={(event) => {
            fillAttribution(event.currentTarget);
            trackHandoff(handoff);
          }}
        >
          <input type="hidden" name="payload" value={serializeCalculatorHandoff(handoff)} />
          {ATTRIBUTION_FIELDS.map((name) => (
            <input key={name} type="hidden" name={name} defaultValue="" disabled />
          ))}
          <Button type="submit" className={buttonClass}>
            {t("tools.resultCard.save.button")}
          </Button>
        </form>
      ) : (
        <Button asChild className={cn("shrink-0", buttonClass)}>
          <a href={appSignupUrl(locale)} onClick={trackSignup}>
            {t("global.mainCta")}
          </a>
        </Button>
      )}
    </div>
  );
}
