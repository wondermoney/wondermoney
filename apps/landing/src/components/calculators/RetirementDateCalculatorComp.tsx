import { useEffect, useRef, useState, type ReactNode } from "react";
import { BadgeCheck, CalendarClock, Hourglass, ScrollText, TrendingUp, type LucideIcon } from "lucide-react";
import CalculatorLayout from "./CalculatorLayout";
import ResultSignupLink from "./ResultSignupLink";
import { DateField } from "@/components/ui/dateField";
import { LATEST_LIFE_EXPECTANCY } from "@/lib/calculators/data/retirementAges";
import {
  EARLIEST_BIRTH,
  PROJECTED_YEAR,
  RETIREMENT_DATE_EXAMPLE,
  computeRetirementDate,
  normalAgeFor,
  timeUntil,
  type RetirementDateResult,
} from "@/lib/calculators/retirementDate";
import { formatAgeMonths, formatDuration, formatLongDate } from "@/lib/calculators/retirementDateFormat";
import { getPageType, pushGtmEvent } from "@/lib/gtm";
import type { Lang } from "@/lib/i18nLocale";
import { toIntlLocale } from "@/lib/numberFormat";
import { toLocalizedPath } from "@/lib/routes";
import { ReactTranslationsProvider, useTranslations } from "@/lib/reactTranslations";

export default function RetirementDateCalculatorComp({ locale }: { locale: Lang }) {
  return <ReactTranslationsProvider locale={locale}><RetirementDateCalculator /></ReactTranslationsProvider>;
}

/** Today in the visitor's own time zone, YYYY-MM-DD. */
function localToday(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

const linkClass = "font-medium text-primary underline underline-offset-4 hover:opacity-80";

function RetirementDateCalculator() {
  const { t, locale } = useTranslations();
  const text = (key: string, values?: Record<string, string>) => t(`tools.retirementDate.${key}`, values);
  const [birth, setBirth] = useState(RETIREMENT_DATE_EXAMPLE);
  // Set once the page runs in the browser, so the prerendered page never depends on its build day.
  const [today, setToday] = useState<string | null>(null);
  useEffect(() => setToday(localToday()), []);
  const used = useRef(false);
  const outcome = computeRetirementDate(birth, today ?? undefined);
  const valid = outcome.ok;
  useEffect(() => {
    if (!valid || used.current || birth === RETIREMENT_DATE_EXAMPLE) return;
    used.current = true;
    // Metadata only: never the date of birth or the result.
    pushGtmEvent({ event: "tool_used", tool: "retirement_date", page_type: getPageType() });
  }, [birth, valid]);
  const result = outcome.ok ? outcome.result : null;
  const error = outcome.ok ? undefined : text(`errors.${outcome.error}`, { date: formatLongDate(locale, EARLIEST_BIRTH) });

  return <CalculatorLayout>
    <div className="rounded-card border border-border bg-background p-6">
      <DateField id="retirement-birth" label={text("fields.birth")} value={birth} onChange={setBirth}
        min={EARLIEST_BIRTH} max={today ?? undefined} error={error} />
    </div>
    <div className="rounded-card border border-border bg-background p-6 lg:sticky lg:top-24">
      <div aria-live="polite" aria-atomic="true">
        {result
          ? <RetirementDateResultView result={result} today={today} text={text} locale={locale} />
          : <p className="text-sm text-muted-foreground">{text("errors.summary")}</p>}
      </div>
      {result && <ResultSignupLink className="mt-5" />}
    </div>
  </CalculatorLayout>;
}

function RetirementDateResultView({ result, today, text, locale }: {
  result: RetirementDateResult;
  today: string | null;
  text: (key: string, values?: Record<string, string>) => string;
  locale: Lang;
}) {
  const estimate = result.status === "estimate";
  const remaining = today ? timeUntil(today, result.date) : null;
  const lifeExpectancy = new Intl.NumberFormat(toIntlLocale(locale), { minimumFractionDigits: 2 }).format(LATEST_LIFE_EXPECTANCY.value);
  const estimateSource = normalAgeFor(PROJECTED_YEAR)?.url ?? LATEST_LIFE_EXPECTANCY.url;
  const rule = result.basis === "portaria"
    ? <a href={result.url} rel="noopener" className={linkClass}>{result.act}</a>
    : <a href={estimateSource} rel="noopener" className={linkClass}>
      {result.basis === "projection"
        ? text("result.ruleProjection", { value: lifeExpectancy, period: LATEST_LIFE_EXPECTANCY.period })
        : text("result.ruleHeld", { year: String(PROJECTED_YEAR) })}
    </a>;

  return <div className="space-y-5">
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium text-foreground">{text("result.date")}</p>
        <span id="retirement-status"
          className={`inline-flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-xs font-medium ${estimate ? "bg-warning/15 text-warning-text" : "bg-success/10 text-success-text"}`}>
          {estimate ? <TrendingUp className="size-3.5" aria-hidden="true" /> : <BadgeCheck className="size-3.5" aria-hidden="true" />}
          {text(`status.${result.status}`)}
        </span>
      </div>
      <p id="retirement-date" className="mt-1 text-2xl font-semibold leading-tight tracking-tight text-primary sm:text-4xl">
        <time dateTime={result.date}>{formatLongDate(locale, result.date)}</time>
      </p>
    </div>
    <dl className="border-t border-border">
      <Fact icon={Hourglass} label={text("result.age", { year: String(result.year) })} value={formatAgeMonths(locale, result.ageMonths)} id="retirement-age" />
      {today && <Fact icon={CalendarClock} label={text("result.remaining")}
        value={remaining ? formatDuration(locale, remaining) : text("result.reached")} id="retirement-remaining" />}
      <Fact icon={ScrollText} label={text("result.rule")} value={rule}
        detail={estimate ? text("result.confirmBy", { year: String(result.year), published: String(result.year - 2) }) : undefined} />
    </dl>
    <p className="text-sm">
      <a href={toLocalizedPath("toolStatePension", locale)} className={linkClass}>{text("result.pensionLink")}</a>
    </p>
  </div>;
}

function Fact({ icon: Icon, label, value, detail, id }: {
  icon: LucideIcon;
  label: string;
  value: ReactNode;
  detail?: string;
  id?: string;
}) {
  return <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-border py-3">
    <dt className="flex items-center gap-2 text-sm text-ink-2">
      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      {label}
    </dt>
    <dd className="ml-auto text-right text-sm font-medium text-foreground sm:text-base">
      <span id={id}>{value}</span>
      {detail && <span className="block text-xs font-normal text-muted-foreground">{detail}</span>}
    </dd>
  </div>;
}
