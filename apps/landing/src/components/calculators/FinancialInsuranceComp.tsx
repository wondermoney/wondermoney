import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarClock, CirclePlus, Coins, Receipt } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { Disclosure } from "@/components/ui/disclosure";
import { ToggleGroup } from "@/components/ui/toggleGroup";
import BrandLogo from "@/components/shared/BrandLogo";
import TrademarkDisclaimer from "@/components/shared/TrademarkDisclaimer";
import CalculatorInput from "./CalculatorInput";
import ResultSignupLink from "./ResultSignupLink";
import { formatAsOfDate } from "./BankAccountsCommon";
import {
  DEFAULT_INSURANCE_FILTERS,
  FINANCIAL_INSURANCE,
  FINANCIAL_INSURANCE_MAX_AMOUNT,
  FINANCIAL_INSURANCE_SOURCE,
  filterInsurance,
  firstYear,
  sortInsurance,
  type FinancialInsurance,
  type InsuranceFilters,
  type LaterRate,
  type PprFilter,
} from "@/lib/calculators/financialInsurance";
import { getPageType, pushGtmEvent } from "@/lib/gtm";
import type { Lang } from "@/lib/i18nLocale";
import { formatMoney, formatNumber, formatPercent } from "@/lib/numberFormat";
import { ReactTranslationsProvider, useTranslations } from "@/lib/reactTranslations";
import { toLocalizedPath } from "@/lib/routes";

const k = (key: string) => `tools.financialInsurance.${key}`;
const PPR_OPTIONS: readonly PprFilter[] = ["all", "ppr", "notPpr"];
const linkClass = "font-medium text-primary underline decoration-primary/40 underline-offset-4 hover:opacity-80";

export default function FinancialInsuranceComp({ locale }: { locale: Lang }) {
  return (
    <ReactTranslationsProvider locale={locale}>
      <FinancialInsuranceComparison />
    </ReactTranslationsProvider>
  );
}

function FinancialInsuranceComparison() {
  const { t, locale } = useTranslations();
  const [filters, setFilters] = useState<InsuranceFilters>({ ...DEFAULT_INSURANCE_FILTERS });
  const [edited, setEdited] = useState(false);
  const usageSent = useRef(false);

  useEffect(() => {
    if (!edited || usageSent.current) return;
    usageSent.current = true;
    // Metadata only: never the amount, the filters or the products shown.
    pushGtmEvent({ event: "tool_used", tool: "financial_insurance", page_type: getPageType() });
  }, [edited]);

  const update = <K extends keyof InsuranceFilters>(field: K, value: InsuranceFilters[K]) => {
    setEdited(true);
    setFilters((current) => ({ ...current, [field]: value }));
  };

  const amountValid =
    Number.isFinite(filters.amount) && filters.amount > 0 && filters.amount <= FINANCIAL_INSURANCE_MAX_AMOUNT;
  const effective = useMemo(
    () => ({ ...filters, amount: amountValid ? filters.amount : Number.NaN }),
    [filters, amountValid],
  );
  const visible = useMemo(() => sortInsurance(filterInsurance(effective)), [effective]);
  const amount = amountValid ? filters.amount : null;
  const amountError = Number.isNaN(filters.amount)
    ? t(k("errors.amountRequired"))
    : filters.amount <= 0
      ? t(k("errors.amountPositive"))
      : filters.amount > FINANCIAL_INSURANCE_MAX_AMOUNT
        ? t(k("errors.amountTooLarge"), {
            max: formatMoney(locale, FINANCIAL_INSURANCE_MAX_AMOUNT, { currency: "EUR", decimals: 0 }),
          })
        : undefined;

  const checkbox = (id: string, field: "topUps" | "noSubscriptionFee") => (
    <label htmlFor={id} className="flex min-h-9 cursor-pointer items-center gap-2 text-sm text-foreground">
      <Checkbox id={id} checked={filters[field]} onChange={(event) => update(field, event.currentTarget.checked)} />
      <span>{t(k(`filters.${field}`))}</span>
    </label>
  );

  return (
    <section aria-labelledby="insurance-title" className="min-w-0 space-y-5">
      <h2 id="insurance-title" className="text-2xl font-semibold tracking-tight text-foreground">
        {t(k("list.title"))}
      </h2>

      <div className="grid gap-5 rounded-card border border-border bg-background p-5 shadow-sm sm:grid-cols-2 sm:p-6 lg:grid-cols-3">
        <CalculatorInput
          id="insurance-amount"
          label={t(k("filters.amount"))}
          value={filters.amount}
          onChange={(value) => update("amount", value)}
          min={0}
          max={FINANCIAL_INSURANCE_MAX_AMOUNT}
          kind="amount"
          step={500}
          prefix="€"
          error={amountError}
        />
        <div className="space-y-1.5">
          <p id="insurance-ppr" className="text-sm font-medium text-foreground">
            {t(k("filters.ppr"))}
          </p>
          <ToggleGroup
            ariaLabelledBy="insurance-ppr"
            options={PPR_OPTIONS.map((value) => ({ value, label: t(k(`filters.pprOptions.${value}`)) }))}
            value={filters.ppr}
            onChange={(value) => update("ppr", value)}
          />
        </div>
        <fieldset className="space-y-1 sm:col-span-2 lg:col-span-1">
          <legend className="mb-1.5 text-sm font-medium text-foreground">{t(k("filters.conditions"))}</legend>
          {checkbox("insurance-topups", "topUps")}
          {checkbox("insurance-nofee", "noSubscriptionFee")}
        </fieldset>
      </div>

      <p className="text-sm text-muted-foreground" aria-live="polite">
        {t(k("count"), { count: String(visible.length), total: String(FINANCIAL_INSURANCE.length) })}
      </p>

      {visible.length === 0 ? (
        <p className="rounded-lg bg-paper-2 px-4 py-3 text-sm text-foreground">{t(k("none"))}</p>
      ) : (
        <>
          <ul
            className="divide-y divide-border rounded-card border border-border bg-background lg:hidden"
            aria-label={t(k("list.title"))}
          >
            {visible.map((product) => (
              <li key={product.id} className="p-4">
                <ProductCard product={product} amount={amount} />
              </li>
            ))}
          </ul>
          <ProductTable products={visible} amount={amount} />
          {amount !== null && <ResultSignupLink topic="savings" />}
        </>
      )}

      <Notices />
      <TrademarkDisclaimer textKey="lp.trademarks.tmGeneric" />
    </section>
  );
}

function useLabels() {
  const { t, locale } = useTranslations();
  const eur = (value: number, decimals = 2) => formatMoney(locale, value, { currency: "EUR", decimals });
  const percent = (value: number) => formatPercent(locale, value, { decimals: 2 });
  const years = (range: Pick<LaterRate, "fromYear" | "toYear">) =>
    range.toYear === null
      ? t(k("rates.fromYear"), { year: String(range.fromYear) })
      : range.toYear === range.fromYear
        ? t(k("rates.year"), { year: String(range.fromYear) })
        : t(k("rates.years"), { from: String(range.fromYear), to: String(range.toYear) });
  const term = (product: FinancialInsurance) =>
    product.termYears === null
      ? t(k("noTerm"))
      : t(k("termYears"), { years: formatNumber(locale, product.termYears, Number.isInteger(product.termYears) ? 0 : 2) });
  const fee = (product: FinancialInsurance) =>
    product.subscriptionFeeMax === null
      ? t(k("noFee"))
      : t(k("feeMax"), { fee: percent(product.subscriptionFeeMax) });
  return { t, locale, eur, percent, years, term, fee };
}

/** Year 1 is the headline; years 2 and 3 when fixed, then the variable rule in Portuguese. */
function RatePath({ product }: { product: FinancialInsurance }) {
  const { percent, years } = useLabels();
  const fixed = product.fixedRates.slice(1);
  return (
    <ul className="space-y-0.5 text-xs text-muted-foreground">
      {fixed.length > 0 && (
        <li>
          {fixed.map((rate, index) => (
            <span key={index}>
              {index > 0 && " · "}
              {years({ fromYear: index + 2, toYear: index + 2 })}{" "}
              <span className="font-mono text-foreground">{percent(rate)}</span>
            </span>
          ))}
        </li>
      )}
      {product.laterRates.map((rate) => (
        <li key={rate.fromYear}>
          {years(rate)}:{" "}
          <span lang="pt-PT" className="whitespace-pre-line text-foreground">
            {rate.text}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Interest({ product, amount, className = "" }: { product: FinancialInsurance; amount: number | null; className?: string }) {
  const { t, eur } = useLabels();
  if (amount === null) return <span className={`text-muted-foreground ${className}`}>–</span>;
  const result = firstYear(product, amount);
  if (!result) return <span className={`text-xs text-muted-foreground ${className}`}>{t(k("belowMinimum"))}</span>;
  return <span className={`font-mono font-semibold text-success-text ${className}`}>{eur(result.interest)}</span>;
}

function Redemption({ product }: { product: FinancialInsurance }) {
  const { t, locale } = useTranslations();
  if (product.redemptionFees.length === 0) return <span className="text-xs text-muted-foreground">{t(k("redemptionNone"))}</span>;
  return (
    <Disclosure variant="plain" summary={t(k("columns.redemption"))} contentClassName="mt-1">
      {locale !== "pt" && <p className="text-xs text-muted-foreground">{t(k("originalLabel"))}</p>}
      <ul lang="pt-PT" className="list-disc space-y-0.5 pl-4 text-xs text-foreground">
        {product.redemptionFees.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </Disclosure>
  );
}

function Facts({ product }: { product: FinancialInsurance }) {
  const { t, eur, term, fee } = useLabels();
  const item = "inline-flex items-center gap-1.5";
  const icon = "size-3.5 shrink-0 text-muted-foreground";
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-foreground">
      <li className={item}>
        <CalendarClock aria-hidden="true" className={icon} />
        <span className="sr-only">{t(k("columns.term"))}: </span>
        {term(product)}
      </li>
      <li className={item}>
        <Coins aria-hidden="true" className={icon} />
        <span className="sr-only">{t(k("columns.minimum"))}: </span>
        <span>{t(k("minimum"), { amount: eur(product.minimum, 0) })}</span>
      </li>
      <li className={item}>
        <CirclePlus aria-hidden="true" className={icon} />
        {t(k(product.topUps ? "topUps.yes" : "topUps.no"))}
      </li>
      <li className={item}>
        <Receipt aria-hidden="true" className={icon} />
        <span className="sr-only">{t(k("columns.subscription"))}: </span>
        {fee(product)}
      </li>
    </ul>
  );
}

function Name({ product }: { product: FinancialInsurance }) {
  const { t } = useTranslations();
  return (
    <span className="flex min-w-0 items-start gap-2.5">
      <BrandLogo name={product.entity} />
      <span className="min-w-0">
        <span className="block font-semibold text-foreground">{product.entity}</span>
        <span className="block text-sm text-muted-foreground">
          {product.product}
          {product.ppr && !/\bPPR\b/.test(product.product) && (
            <span className="ml-1.5 inline-block rounded-full bg-paper-2 px-2 py-0.5 text-xs font-medium text-foreground">
              {t(k("pprBadge"))}
            </span>
          )}
        </span>
      </span>
    </span>
  );
}

function ProductCard({ product, amount }: { product: FinancialInsurance; amount: number | null }) {
  const { t, percent } = useLabels();
  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <Name product={product} />
        <div className="shrink-0 text-right">
          <p className="font-mono text-xl font-semibold text-foreground">{percent(product.fixedRates[0])}</p>
          <p className="text-xs text-muted-foreground">{t(k("columns.firstYear"))}</p>
        </div>
      </div>
      <div className="mt-3 flex items-baseline justify-between gap-3 border-t border-border-2 pt-3">
        <p className="text-sm text-muted-foreground">{t(k("columns.interest"))}</p>
        <Interest product={product} amount={amount} className="text-lg" />
      </div>
      <div className="mt-3 space-y-2">
        <RatePath product={product} />
        <Facts product={product} />
        <Redemption product={product} />
      </div>
    </>
  );
}

function ProductTable({ products, amount }: { products: readonly FinancialInsurance[]; amount: number | null }) {
  const { t, percent } = useLabels();
  const head = "px-3 py-2 font-medium";
  return (
    <div className="hidden overflow-x-auto rounded-lg border border-border lg:block">
      <table className="w-full text-sm">
        <caption className="sr-only">{t(k("list.caption"))}</caption>
        <thead className="bg-paper-2 text-muted-foreground">
          <tr>
            <th scope="col" className={`${head} text-right`}>{t(k("columns.firstYear"))}</th>
            <th scope="col" className={`${head} text-left`}>{t(k("columns.product"))}</th>
            <th scope="col" className={`${head} text-left`}>{t(k("columns.nextYears"))}</th>
            <th scope="col" className={`${head} text-right`}>{t(k("columns.interest"))}</th>
            <th scope="col" className={`${head} text-left`}>{t(k("columns.conditions"))}</th>
          </tr>
        </thead>
        <tbody>
          {products.map((product) => (
            <tr key={product.id} className="border-t border-border-2 align-top">
              <td className="whitespace-nowrap px-3 py-3 text-right font-mono text-base font-semibold text-foreground">
                {percent(product.fixedRates[0])}
              </td>
              <th scope="row" className="min-w-[12rem] px-3 py-3 text-left font-normal">
                <Name product={product} />
              </th>
              <td className="min-w-[14rem] max-w-xs px-3 py-3">
                <RatePath product={product} />
              </td>
              <td className="whitespace-nowrap px-3 py-3 text-right">
                <Interest product={product} amount={amount} />
              </td>
              <td className="min-w-[16rem] space-y-2 px-3 py-3">
                <Facts product={product} />
                <Redemption product={product} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Notices() {
  const { t, locale } = useTranslations();
  return (
    <div className="space-y-2 rounded-lg bg-paper-2 px-4 py-3 text-sm text-foreground">
      <p className="font-semibold">{t(k("notices.asOf"), { date: formatAsOfDate(locale, FINANCIAL_INSURANCE_SOURCE.asOf) })}</p>
      <ul className="list-disc space-y-1 pl-5">
        <li>{t(k("notices.assumptions"))}</li>
        <li>{t(k("notices.guarantee"))}</li>
        <li>
          {t(k("notices.tax"))}{" "}
          <a href={toLocalizedPath("pageSavingsGuide", locale)} className={linkClass}>
            {t(k("notices.taxLink"))}
          </a>
        </li>
        <li>
          {t(k("notices.ppr"))}{" "}
          <a href={toLocalizedPath("toolPprComparison", locale)} className={linkClass}>
            {t(k("notices.pprLink"))}
          </a>
        </li>
        <li>{t(k("notices.confirm"))}</li>
        <li>{t(k("notices.educational"))}</li>
      </ul>
      <p className="text-xs text-muted-foreground">{t(k("sourceNote"))}</p>
    </div>
  );
}
