import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import CalculatorInput from "./CalculatorInput";
import ResultSaveCard from "./ResultSaveCard";
import {
  BANK_INTEREST_EXAMPLE_AMOUNT,
  BANK_INTEREST_MAX_AMOUNT,
  BANK_INTEREST_TAX_RATE,
  DEFAULT_REMUNERATED_FILTERS,
  filterRemuneratedAccounts,
  isRateRange,
  sortRemuneratedAccounts,
  type IbanFilter,
  type NetInterest,
  type RemuneratedFilters,
  type SortKey,
  type TaxFilter,
} from "@/lib/calculators/bankAccounts";
import {
  REMUNERATED_ACCOUNTS,
  REMUNERATED_ACCOUNTS_AS_OF,
  type RemuneratedAccount,
  type RemuneratedAccountType,
} from "@/lib/calculators/data/remuneratedAccounts";
import { getPageType, pushGtmEvent } from "@/lib/gtm";
import type { Lang } from "@/lib/i18nLocale";
import { formatMoney, formatPercent } from "@/lib/numberFormat";
import { ReactTranslationsProvider, useTranslations } from "@/lib/reactTranslations";
import { toLocalizedPath } from "@/lib/routes";
import { AsOfBanner, BankNotices, OriginalNotes, YesMark } from "./BankAccountsCommon";
import { Select } from "@/components/ui/select";
import { Field } from "@/components/ui/field";
import { accountFrom, DEFAULT_CONTRIBUTION_SCHEDULE, defaultStartMonth, projectContributions, startMonthOptions, validateContributionSchedule, type ContributionProjection as RowProjection, type ContributionSchedule } from "@/lib/calculators/accountContributions";
import { ACCOUNT_CONTRIBUTION_REVIEWED, ACCOUNT_CONTRIBUTION_SOURCES } from "@/lib/calculators/data/accountContributionTerms";
import { lisbonMonth } from "@/lib/lisbonMonth";

const k = (key: string) => `tools.remuneratedAccounts.${key}`;
const TYPES: readonly RemuneratedAccountType[] = ["ordem", "poupancaComIban", "poupancaSemIban", "dividaPublica", "seguro"];
const IBAN_OPTIONS: readonly IbanFilter[] = ["any", "withIban", "withoutIban"];
const TAX_OPTIONS: readonly TaxFilter[] = ["any", "withheld", "foreign"];
const SORTS: readonly SortKey[] = ["tanbDesc", "tanbAsc", "netDesc"];

const noSubscription = () => () => {};

/** `builtIn` is the month the page was built in, "YYYY-MM": the prerendered page opens on it, and the browser on the visit's. */
export default function RemuneratedAccountsComp({ locale, builtIn }: { locale: Lang; builtIn: string }) {
  return (
    <ReactTranslationsProvider locale={locale}>
      <RemuneratedAccounts builtIn={builtIn} />
    </ReactTranslationsProvider>
  );
}

function RemuneratedAccounts({ builtIn }: { builtIn: string }) {
  const { t, locale } = useTranslations();
  const [amount, setAmount] = useState<number>(BANK_INTEREST_EXAMPLE_AMOUNT);
  const currentMonth = useSyncExternalStore(noSubscription, () => lisbonMonth(new Date()), () => builtIn);
  const [edited, setEdited] = useState<Partial<ContributionSchedule>>({});
  const schedule = useMemo<ContributionSchedule>(
    () => ({ ...DEFAULT_CONTRIBUTION_SCHEDULE, startMonth: defaultStartMonth(currentMonth), ...edited }),
    [currentMonth, edited],
  );
  const [filters, setFilters] = useState<RemuneratedFilters>({ ...DEFAULT_REMUNERATED_FILTERS });
  const [sort, setSort] = useState<SortKey>("tanbDesc");
  const [touched, setTouched] = useState(false);
  const usageSent = useRef(false);

  useEffect(() => {
    if (!touched || usageSent.current) return;
    usageSent.current = true;
    // Metadata only: never the amount, the filters, the sort or any account.
    pushGtmEvent({ event: "tool_used", tool: "remunerated_accounts", page_type: getPageType() });
  }, [touched]);

  const amountError = Number.isNaN(amount)
    ? "required"
    : amount < 0
      ? "negative"
      : amount > BANK_INTEREST_MAX_AMOUNT
        ? "tooLarge"
        : null;

  const scheduleError = validateContributionSchedule(schedule);
  const invalid = !!amountError || !!scheduleError;
  const rows = useMemo(() => {
    const filtered = filterRemuneratedAccounts(REMUNERATED_ACCOUNTS, filters);
    const projections: RowProjection[] = [];
    for (const account of filtered) {
      const projection = invalid ? { account: accountFrom(account, schedule.startMonth), single: null, plans: [], netLow: null, netHigh: null } : projectContributions(account, amount, schedule);
      if (projection) projections.push(projection);
    }
    // Without a valid amount there is no net figure to sort by; fall back to the rate.
    return sortRemuneratedAccounts(projections, invalid && sort === "netDesc" ? "tanbDesc" : sort);
  }, [amount, invalid, schedule, filters, sort]);

  const touch = () => setTouched(true);
  const setScheduleField = <K extends keyof ContributionSchedule>(key: K, value: ContributionSchedule[K]) => {
    touch();
    setEdited((current) => ({ ...current, [key]: value }));
  };
  const setFilter = <K extends keyof RemuneratedFilters>(key: K, value: RemuneratedFilters[K]) => {
    touch();
    setFilters((current) => ({ ...current, [key]: value }));
  };
  const eur = (value: number, decimals = 0) => formatMoney(locale, value, { currency: "EUR", decimals });


  return (
    <>
      <h2 className="text-2xl font-semibold tracking-tight text-foreground">{t(k("calculator.title"))}</h2>
      <p className="mt-2 max-w-3xl text-sm text-muted-foreground">
        {t(k("calculator.intro"), { tax: String(BANK_INTEREST_TAX_RATE) })}
      </p>
      <div className="mt-6 grid gap-5 rounded-card border border-border bg-background p-5 shadow-sm sm:grid-cols-2 sm:p-6 lg:grid-cols-4">
        <div className="sm:col-span-2 lg:col-span-1">
          <CalculatorInput
            id="remunerated-amount"
            label={t(k("fields.amount"))}
            value={amount}
            onChange={(value) => {
              touch();
              setAmount(value);
            }}
            min={0}
            max={BANK_INTEREST_MAX_AMOUNT}
            kind="amount"
            step={500}
            prefix="€"
            helpText={t(k("help.amount"))}
            error={amountError ? t(k(`errors.amount.${amountError}`), { max: eur(BANK_INTEREST_MAX_AMOUNT) }) : undefined}
          />
        </div>
        <CalculatorInput id="remunerated-contribution" label={t(k("fields.contribution"))} value={schedule.contribution}
          onChange={(value) => setScheduleField("contribution", value)} prefix="€" min={0} kind="amount" max={BANK_INTEREST_MAX_AMOUNT}
          error={scheduleError === "contribution" ? t(k("projection.errors.contribution"), { max: eur(BANK_INTEREST_MAX_AMOUNT) }) : undefined} />
        <CalculatorInput id="remunerated-period" label={t(k("fields.period"))} value={schedule.months}
          onChange={(value) => setScheduleField("months", value)} min={1} max={120}
          error={scheduleError === "period" ? t(k("projection.errors.period")) : undefined} />
        <Field id="remunerated-frequency" label={t(k("fields.frequency"))}>
          <Select id="remunerated-frequency" value={schedule.everyMonths} onChange={(event) => setScheduleField("everyMonths", Number(event.currentTarget.value) as ContributionSchedule["everyMonths"])}>
            {[1, 3, 12].map((months) => <option key={months} value={months}>{t(k(`projection.frequency.${months}`))}</option>)}
          </Select>
        </Field>
        <Field id="remunerated-timing" label={t(k("fields.timing"))}>
          <Select id="remunerated-timing" value={schedule.timing} onChange={(event) => setScheduleField("timing", event.currentTarget.value as ContributionSchedule["timing"])}>
            <option value="start">{t(k("projection.start"))}</option><option value="end">{t(k("projection.end"))}</option>
          </Select>
        </Field>
        <Field id="remunerated-start" label={t(k("fields.startMonth"))}>
          <Select id="remunerated-start" value={schedule.startMonth} onChange={(event) => setScheduleField("startMonth", event.currentTarget.value)}>
            {startMonthOptions(currentMonth).map((value) => (
              <option key={value} value={value}>{new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${value}-01T00:00:00Z`))}</option>
            ))}
          </Select>
        </Field>
        <Field id="remunerated-type" label={t(k("filters.type"))}>
          <Select
            id="remunerated-type"
            value={filters.type}
            onChange={(event) => setFilter("type", event.currentTarget.value as RemuneratedFilters["type"])}
          >
            <option value="any">{t(k("filters.any"))}</option>
            {TYPES.map((type) => (
              <option key={type} value={type}>
                {t(k(`types.${type}`))}
              </option>
            ))}
          </Select>
        </Field>
        <Field id="remunerated-iban" label={t(k("filters.iban"))}>
          <Select
            id="remunerated-iban"
            value={filters.iban}
            onChange={(event) => setFilter("iban", event.currentTarget.value as IbanFilter)}
          >
            {IBAN_OPTIONS.map((option) => (
              <option key={option} value={option}>
                {t(k(`iban.${option}`))}
              </option>
            ))}
          </Select>
        </Field>
        <Field id="remunerated-tax" label={t(k("filters.tax"))}>
          <Select
            id="remunerated-tax"
            value={filters.tax}
            onChange={(event) => setFilter("tax", event.currentTarget.value as TaxFilter)}
          >
            {TAX_OPTIONS.map((option) => (
              <option key={option} value={option}>
                {t(k(`tax.${option}`))}
              </option>
            ))}
          </Select>
        </Field>
        <label className="flex min-h-11 cursor-pointer items-center gap-2 self-end text-sm font-medium text-foreground">
          <Checkbox
            checked={filters.twoHoldersOnly}
            onChange={(event) => setFilter("twoHoldersOnly", event.currentTarget.checked)}
            className="h-5 w-5"
          />
          {t(k("filters.twoHolders"))}
        </label>
        <Field id="remunerated-sort" label={t(k("sort.label"))}>
          <Select
            id="remunerated-sort"
            value={sort}
            onChange={(event) => {
              touch();
              setSort(event.currentTarget.value as SortKey);
            }}
          >
            {SORTS.map((option) => (
              <option key={option} value={option}>
                {t(k(`sort.${option}`))}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <p className="mt-4 text-sm text-muted-foreground" aria-live="polite">
        {t(k("count"), { shown: String(rows.length), total: String(REMUNERATED_ACCOUNTS.length) })}
      </p>
      <p className="mt-1 text-xs text-muted-foreground">{t(k("assumptions"), { tax: String(BANK_INTEREST_TAX_RATE) })}</p>
      {rows.length === 0 && <p className="mt-6 text-sm text-muted-foreground">{t(k("empty"))}</p>}
      <ul className="mt-4 divide-y divide-border rounded-card border border-border bg-background lg:hidden">
        {rows.map((row) => (
          <li key={row.account.id} className={`p-4 ${row.account.highlighted ? "bg-paper-2" : ""}`}>
            <RowCard row={row} showNet={!invalid} />
          </li>
        ))}
      </ul>
      <div className="mt-4 hidden overflow-x-auto rounded-lg border border-border lg:block">
        <table className="w-full text-sm">
          <caption className="sr-only">{t(k("caption"))}</caption>
          <thead className="bg-paper-2 text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 text-right font-medium">{t(k("columns.tanb"))}</th>
              <th scope="col" className="px-3 py-2 text-left font-medium">{t(k("columns.account"))}</th>
              <th scope="col" className="px-3 py-2 text-left font-medium">{t(k("columns.limits"))}</th>
              <th scope="col" className="px-3 py-2 text-center font-medium">{t(k("columns.instant"))}</th>
              <th scope="col" className="px-3 py-2 text-center font-medium">{t(k("columns.holders"))}</th>
              <th scope="col" className="px-3 py-2 text-left font-medium">{t(k("columns.tax"))}</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">{t(k("columns.net"), { tax: String(BANK_INTEREST_TAX_RATE) })}</th>
              <th scope="col" className="px-3 py-2 text-left font-medium">{t(k("columns.notes"))}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <RowTable key={row.account.id} row={row} showNet={!invalid} />
            ))}
          </tbody>
        </table>
      </div>
      {!invalid && rows.length > 0 && <ResultSaveCard topic="savings" className="mt-4" />}
      <section className="mt-8 text-sm text-muted-foreground">
        <h3 className="font-semibold text-foreground">{t(k("projection.sources"), { date: ACCOUNT_CONTRIBUTION_REVIEWED })}</h3>
        <ul className="mt-2 space-y-1">
          {ACCOUNT_CONTRIBUTION_SOURCES.map((source) => <li key={source.name}>
            <a className="text-primary underline underline-offset-4" href={source.url} target="_blank" rel="noopener noreferrer">{source.name}</a>
            {source.effective ? ` · ${t(k("projection.effective"), { date: source.effective })}` : ` · ${t(k("projection.undated"))}`}
          </li>)}
        </ul>
        <p className="mt-2">{t(k("projection.rules"))}</p>
      </section>
      <AsOfBanner className="mt-12" asOf={REMUNERATED_ACCOUNTS_AS_OF} />
      <BankNotices />
    </>
  );
}

function useLabels() {
  const { t, locale } = useTranslations();
  const eur = (value: number, decimals = 0) => formatMoney(locale, value, { currency: "EUR", decimals });
  const percent = (value: number) => formatPercent(locale, value, { decimals: 2 });
  const rate = (account: RemuneratedAccount) =>
    isRateRange(account)
      ? t(k("rateRange"), { from: percent(account.tanbMin), to: percent(account.tanbMax) })
      : percent(account.tanbMax);
  const term = (account: RemuneratedAccount) =>
    account.termSeeNotes
      ? t(k("seeNotes"))
      : account.termMonths !== null
        ? t(k("months"), { count: String(account.termMonths) })
        : null;
  const bound = (value: number | null, seeNotes: boolean) =>
    value === null ? null : seeNotes ? `${eur(value)} (${t(k("seeNotes"))})` : eur(value);
  const range = (account: RemuneratedAccount) => {
    const min = bound(account.minimum, account.minimumSeeNotes);
    const max = bound(account.maximum, account.maximumSeeNotes);
    return {
      min: min ?? t(k("noLimit")),
      max: max ?? t(k("noLimit")),
    };
  };
  const net = (row: RowProjection) => {
    if (row.single) return eur(row.single.net, 2);
    if (row.netLow === null || row.netHigh === null) return t(k("seeNotes"));
    return t(k("rateRange"), { from: eur(row.netLow, 2), to: eur(row.netHigh, 2) });
  };
  return { t, eur, percent, rate, term, range, net, locale };
}

function TaxBadge({ account }: { account: RemuneratedAccount }) {
  const { t } = useTranslations();
  return account.irsNotWithheld ? (
    <span className="inline-block rounded-full bg-paper-2 px-2 py-0.5 text-xs font-medium text-foreground">
      {t(k("tax.foreignBadge"))}
    </span>
  ) : (
    <span className="text-xs text-muted-foreground">{t(k("tax.withheldBadge"))}</span>
  );
}

function HoldersCell({ account }: { account: RemuneratedAccount }) {
  const { t } = useTranslations();
  if (account.twoHolders === "paidPlan") return <span className="text-xs">{t(k("holdersPaidPlan"))}</span>;
  return <YesMark value={account.twoHolders === "yes"} />;
}

function Caveats({ row }: { row: RowProjection }) {
  const { t, eur } = useLabels();
  const { account } = row;
  const results: NetInterest[] = row.single ? [row.single] : row.plans.map((plan) => plan.result);
  const items: string[] = [];
  if (results.some((result) => result.belowMinimum))
    items.push(t(k("result.belowMinimum"), { min: eur(account.minimum ?? 0) }));
  if (results.some((result) => result.capped))
    items.push(t(k("result.capped"), { max: eur(account.maximum ?? 0) }));
  if ((row.single ? [row.single] : row.plans.map(({ result }) => result)).some((result) => result.rateChanged))
    items.push(t(k("projection.rateChanged")));
  if (account.termSeeNotes) items.push(t(k("result.termNotes")));
  if (items.length === 0) return null;
  return (
    <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
      {items.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  );
}

function Plans({ row }: { row: RowProjection }) {
  const { t, eur, percent } = useLabels();
  if (row.plans.length === 0) return null;
  return (
    <div className="mt-2">
      <p className="text-xs font-medium text-muted-foreground">{t(k("plans.title"))}</p>
      <ul className="mt-1 space-y-0.5 text-sm text-foreground">
        {row.plans.map(({ plan, result }) => (
          <li key={plan.name}>
            {t(k("plans.line"), {
              plan: plan.name,
              rate: percent(plan.ratePct),
              fee: plan.monthlyFee === 0 ? t(k("plans.noFee")) : t(k("plans.fee"), { fee: eur(plan.monthlyFee, 2) }),
              net: eur(result.net, 2),
            })}
            {` · ${t(k("projection.ending"), { amount: eur(result.endingBalance, 2) })}`}
          </li>
        ))}
      </ul>
    </div>
  );
}

function EndingBalance({ row }: { row: RowProjection }) {
  const { t, eur } = useLabels();
  if (row.unavailable) return <p className="text-xs text-muted-foreground">{t(k("projection.depositLimit"))}</p>;
  const outcomes = row.single ? [row.single] : row.plans.map(({ result }) => result);
  if (!outcomes.length) return null;
  const balances = outcomes.map((result) => result.endingBalance);
  const amount = balances.length === 1 ? eur(balances[0], 2) : t(k("rateRange"), { from: eur(Math.min(...balances), 2), to: eur(Math.max(...balances), 2) });
  return <p className="mt-1 text-xs text-muted-foreground">{t(k("projection.ending"), { amount })}</p>;
}

function ProductLink({ account }: { account: RemuneratedAccount }) {
  const { t, locale } = useTranslations();
  if (!account.highlighted) return null;
  return (
    <p className="mt-1 text-xs">
      <a
        href={toLocalizedPath("toolSavingsCertificates", locale)}
        className="font-medium text-primary underline decoration-primary/40 underline-offset-4 hover:opacity-80"
      >
        {t(k("certificatesLink"))}
      </a>
    </p>
  );
}

function RowCard({ row, showNet }: { row: RowProjection; showNet: boolean }) {
  const { t, rate, term, range, net } = useLabels();
  const { account } = row;
  const { min, max } = range(account);
  const termLabel = term(account);
  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="break-words text-base font-semibold text-foreground">{account.entity}</p>
          <p className="break-words text-sm text-muted-foreground">{account.product}</p>
        </div>
        <p className="shrink-0 text-right font-mono text-xl font-semibold text-foreground">{rate(account)}</p>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        {t(k(`types.${account.type}`))}
        {termLabel ? ` · ${t(k("columns.term"))}: ${termLabel}` : ""}
      </p>
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
        <div>
          <dt className="text-muted-foreground">{t(k("columns.minimum"))}</dt>
          <dd className="font-mono">{min}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t(k("columns.maximum"))}</dt>
          <dd className="font-mono">{max}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t(k("columns.instant"))}</dt>
          <dd><YesMark value={account.instantTransfer} /></dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t(k("columns.holders"))}</dt>
          <dd><HoldersCell account={account} /></dd>
        </div>
      </dl>
      <p className="mt-2"><TaxBadge account={account} /></p>
      {showNet && (
        <div className="mt-3 border-t border-border-2 pt-3">
          <p className="text-sm text-muted-foreground">{t(k("columns.net"), { tax: String(BANK_INTEREST_TAX_RATE) })}</p>
          <p className="font-mono text-lg font-semibold text-foreground">{net(row)}</p>
          <EndingBalance row={row} />
          <Caveats row={row} />
        </div>
      )}
      {showNet && <Plans row={row} />}
      <ProductLink account={account} />
      <OriginalNotes notes={account.notes} className="mt-3" />
    </>
  );
}

function RowTable({ row, showNet }: { row: RowProjection; showNet: boolean }) {
  const { t, rate, term, range, net } = useLabels();
  const { account } = row;
  const { min, max } = range(account);
  const termLabel = term(account);
  return (
    <tr className={`border-t border-border-2 align-top ${account.highlighted ? "bg-paper-2" : ""}`}>
      <td className="whitespace-nowrap px-3 py-3 text-right font-mono font-semibold text-foreground">{rate(account)}</td>
      <th scope="row" className="min-w-[10rem] px-3 py-3 text-left font-normal">
        <span className="font-semibold text-foreground">{account.entity}</span>
        <span className="block text-muted-foreground">{account.product}</span>
        <span className="block text-xs text-muted-foreground">
          {t(k(`types.${account.type}`))}
          {termLabel ? ` · ${t(k("columns.term"))}: ${termLabel}` : ""}
        </span>
        <ProductLink account={account} />
      </th>
      <td className="whitespace-nowrap px-3 py-3 font-mono text-xs">
        {/* The labels in the body face; only the amounts are figures. */}
        <span className="block"><span className="font-sans text-muted-foreground">{t(k("columns.minimum"))}:</span> {min}</span>
        <span className="block"><span className="font-sans text-muted-foreground">{t(k("columns.maximum"))}:</span> {max}</span>
      </td>
      <td className="px-3 py-3 text-center"><YesMark value={account.instantTransfer} /></td>
      <td className="px-3 py-3 text-center"><HoldersCell account={account} /></td>
      <td className="px-3 py-3"><TaxBadge account={account} /></td>
      <td className="px-3 py-3 text-right">
        {showNet ? (
          <>
            <span className="whitespace-nowrap font-mono font-semibold text-foreground">{net(row)}</span>
            <EndingBalance row={row} />
            <Caveats row={row} />
          </>
        ) : (
          <span className="text-muted-foreground">–</span>
        )}
      </td>
      <td className="min-w-64 px-3 py-3">
        <OriginalNotes notes={account.notes} showLabel={false} />
        {showNet && <Plans row={row} />}
      </td>
    </tr>
  );
}
