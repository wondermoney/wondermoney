import { useRef, useState } from 'react';
import { parsePortfolioTaxReview, PORTFOLIO_TAX_FILE_MAX_BYTES } from '@wondermoney/shared/portfolio-tax-review';
import { Button } from '@/components/ui/button';
import { CheckboxField } from '@/components/ui/checkbox';
import { DateField } from '@/components/ui/dateField';
import { FieldMessage } from '@/components/ui/fieldMessage';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { appPortfolioUrl } from '@/lib/appLinks';
import { ASSET_KINDS, INVESTMENT_TAX, type InvestmentOperation, type InvestmentTaxYear } from '@/lib/calculators/investmentTax';
import { draftPortfolioSale, isOutsideReportYear, needsMonetaryCorrection, reviewedPortfolioOperations, type PortfolioSaleDraft } from '@/lib/calculators/portfolioTaxReview';
import { formatMoney, toIntlLocale } from '@/lib/numberFormat';
import { useTranslations } from '@/lib/reactTranslations';
import CalculatorInput from './CalculatorInput';

const k = (key: string) => `tools.investmentTax.portfolio.${key}`;

/** Local files are held in memory only. Unreviewed accounting rows never enter the estimate. */
export default function PortfolioSalesReview({ year, onApply }: {
  /** The year of the sales already in the estimate. */
  year: InvestmentTaxYear;
  onApply: (operations: InvestmentOperation[], replace: boolean, year: InvestmentTaxYear) => void;
}) {
  const { t, locale } = useTranslations();
  const [drafts, setDrafts] = useState<PortfolioSaleDraft[]>([]);
  const [reportYear, setReportYear] = useState<InvestmentTaxYear>(year);
  const [error, setError] = useState('');
  const [applied, setApplied] = useState(false);
  const [replace, setReplace] = useState(true);
  const appliedKeys = useRef(new Set<number>());
  const sequence = useRef(0);
  const readVersion = useRef(0);
  const operations = reviewedPortfolioOperations(drafts);
  const duplicate = !replace && drafts.some((row) => appliedKeys.current.has(row.source.transactionKey));
  const otherYear = !replace && reportYear !== year;
  const update = (id: string, patch: Partial<PortfolioSaleDraft>) => {
    setDrafts((rows) => rows.map((row) => row.id === id ? { ...row, confirmed: false, ...patch } : row));
  };
  const money = (value: number, currency: string | null) => currency
    ? new Intl.NumberFormat(toIntlLocale(locale), { style: 'currency', currency }).format(value)
    : `${value} —`;

  const readFile = async (file: File | undefined) => {
    if (!file) return;
    const version = ++readVersion.current;
    setError('');
    setDrafts([]);
    setApplied(false);
    try {
      if (file.size > PORTFOLIO_TAX_FILE_MAX_BYTES) throw new Error('size');
      // One year per file: the parser refuses a sale from any other, so each file keeps its year's rules.
      const report = parsePortfolioTaxReview(await file.text());
      if (version !== readVersion.current) return;
      setReportYear(report.year);
      setDrafts(report.sales.map((sale) => draftPortfolioSale(sale, report.reportCurrency, String(sequence.current++))));
    } catch {
      if (version !== readVersion.current) return;
      setError(t(k('invalid')));
    }
  };

  return (
    <section id="portfolio-review" className="ph-no-capture space-y-4 rounded-md border border-border p-4" aria-labelledby="portfolio-review-title">
      <h2 id="portfolio-review-title" className="text-lg font-semibold">{t(k('title'))}</h2>
      <p className="text-sm text-muted-foreground">{t(k('intro'))}</p>
      {/* For existing users on purpose: the import reads the tax-review file the app's portfolio
          downloads, which only someone with an account has, so this opens their portfolio (the app's
          login first when signed out). Allowed in `signedInAppLinks.test.tsx`. */}
      <a href={appPortfolioUrl(locale)} className="inline-flex min-h-11 items-center text-sm text-primary underline">{t(k('appLink'))}</a>
      <div className="space-y-2">
        <label htmlFor="portfolio-review-file" className="block text-sm font-medium">{t(k('file'))}</label>
        <Input id="portfolio-review-file" type="file" accept=".json,application/json" onChange={(event) => {
          void readFile(event.currentTarget.files?.[0]);
          event.currentTarget.value = '';
        }} />
        <FieldMessage>{t(k('privacy'))}</FieldMessage>
      </div>
      {error && <FieldMessage tone="error" role="alert">{error}</FieldMessage>}
      {applied && <p role="status" className="text-sm">{t(k('applied'))}</p>}
      {drafts.length > 0 && <>
        <ul className="list-disc space-y-2 pl-5 text-sm text-muted-foreground">
          <li>{t(k('lots'))} <a className="text-primary underline" href={INVESTMENT_TAX.sources.balance}>CIRS 43.º</a></li>
          <li>{t(k('fees'))} <a className="text-primary underline" href={INVESTMENT_TAX.sources.expenses}>CIRS 51.º</a></li>
          <li>{t(k('fx'))} <a className="text-primary underline" href={INVESTMENT_TAX.sources.currency}>CIRS 23.º</a></li>
          <li>{t(k('scope'))} <a className="text-primary underline" href={INVESTMENT_TAX.sources.correction}>CIRS 50.º</a></li>
        </ul>
        {drafts.map((row, index) => {
          const valid = reviewedPortfolioOperations([row]);
          const label = (field: string) => t(k(field));
          const input = (field: 'acquiredOn' | 'soldOn' | 'acquisition' | 'realisation' | 'expenses') => {
            const id = `portfolio-review-${row.id}-${field}`;
            if (field === 'acquiredOn' || field === 'soldOn') {
              return <DateField id={id} label={label(field)} value={row[field]} className="font-mono tabular-nums"
                onChange={(value) => update(row.id, { [field]: value })} />;
            }
            return <CalculatorInput id={id} label={label(field)} kind="amount" prefix="€" min={0} step={0.01}
              value={row[field] === '' ? Number.NaN : Number(row[field])}
              onChange={(value) => update(row.id, { [field]: Number.isNaN(value) ? '' : String(value) })} />;
          };
          return <fieldset key={row.id} className="space-y-3 rounded-md border border-border p-4">
            <legend className="px-1 text-sm font-medium">{t(k('row'), { number: String(index + 1) })} · {row.source.symbol}</legend>
            <p className="text-sm font-medium">{valid ? t(k('ready')) : t(k('needsReview'))}</p>
            <p className="text-sm text-muted-foreground">{row.source.portfolioName} · <span className="font-mono">{row.source.date.slice(0, 10)} · {new Intl.NumberFormat(toIntlLocale(locale), { maximumFractionDigits: 8 }).format(row.source.quantity)}</span></p>
            <p className="font-mono text-sm text-muted-foreground tabular-nums">{t(k('accounting'), {
              cost: money(row.source.costBasis, row.source.currencyCode),
              proceeds: money(row.source.proceeds, row.source.currencyCode),
              currency: row.reportCurrency,
              oldest: row.source.holdingPeriodStart?.slice(0, 10) ?? '—',
            })}</p>
            {(row.reportCurrency !== 'EUR' || row.source.currencyCode !== 'EUR') && <FieldMessage tone="status">{t(k('currencyWarning'))}</FieldMessage>}
            {row.source.feeConversionIncomplete && <FieldMessage tone="status">{t(k('feeWarning'))}</FieldMessage>}
            {!row.source.holdingPeriodStart && <FieldMessage tone="status">{t(k('dateWarning'))}</FieldMessage>}
            {isOutsideReportYear(row) && <FieldMessage tone="error" role="alert">{t(k('yearWarning'), { year: String(reportYear) })}</FieldMessage>}
            {needsMonetaryCorrection(row) && <FieldMessage tone="error" role="alert">{t(k('correctionWarning'))}</FieldMessage>}
            <div className="space-y-1.5">
              <label htmlFor={`portfolio-review-${row.id}-asset`} className="block text-sm font-medium">{t('tools.investmentTax.fields.asset')}</label>
              <Select id={`portfolio-review-${row.id}-asset`} value={row.asset} onChange={(event) => update(row.id, { asset: event.currentTarget.value as PortfolioSaleDraft['asset'] })}>
                <option value="">{t(k('chooseAsset'))}</option>
                {ASSET_KINDS.map((asset) => <option key={asset} value={asset}>{t(`tools.investmentTax.assets.${asset}`)}</option>)}
              </Select>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {input('acquiredOn')}{input('soldOn')}{input('acquisition')}{input('realisation')}{input('expenses')}
            </div>
            <CheckboxField label={t(k('confirm'))} checked={row.confirmed} onChange={(confirmed) => update(row.id, { confirmed })} />
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" type="button" className="min-h-11" onClick={() => {
                const extra = { ...row, id: String(sequence.current++), acquiredOn: '', acquisition: '', realisation: '', expenses: '0', confirmed: false };
                setDrafts((rows) => rows.flatMap((item) => item.id === row.id ? [{ ...item, confirmed: false }, extra] : [item]));
              }}>{t(k('split'))}</Button>
              <Button variant="ghost" type="button" className="min-h-11" onClick={() => setDrafts((rows) => rows.filter((item) => item.id !== row.id))}>{t(k('exclude'))}</Button>
            </div>
          </fieldset>;
        })}
        <FieldMessage>{t(k('splitHelp'))}</FieldMessage>
        <CheckboxField label={t(k('replace'))} checked={replace} onChange={setReplace} />
        {duplicate && <FieldMessage tone="error" role="alert">{t(k('duplicate'))}</FieldMessage>}
        {otherYear && <FieldMessage tone="error" role="alert">{t(k('otherYear'), { file: String(reportYear), year: String(year) })}</FieldMessage>}
        <Button type="button" className="h-auto min-h-11 max-w-full whitespace-normal py-2" disabled={!operations || duplicate || otherYear} onClick={() => {
          if (!operations || duplicate || otherYear) return;
          if (replace) appliedKeys.current.clear();
          drafts.forEach((row) => appliedKeys.current.add(row.source.transactionKey));
          onApply(operations, replace, reportYear);
          setDrafts([]);
          setApplied(true);
        }}>{t(k('apply'))}</Button>
        {operations && <p className="font-mono text-sm tabular-nums">{t(k('balance'), { amount: formatMoney(locale,
          operations.reduce((sum, operation) => sum + Math.round(operation.realisation * 100) - Math.round(operation.acquisition * 100) - Math.round(operation.expenses * 100), 0) / 100,
          { decimals: 2 }) })}</p>}
      </>}
      <p className="text-sm text-muted-foreground">{t(k('example'))}</p>
      <p className="text-xs text-muted-foreground">{t(k('reviewed'))}</p>
    </section>
  );
}
