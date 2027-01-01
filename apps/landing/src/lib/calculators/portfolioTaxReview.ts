import { calendarDay, type PortfolioTaxSale } from '@wondermoney/shared/portfolio-tax-review';
import { INVESTMENT_TAX_LIMITS, type InvestmentOperation } from './investmentTax';
import { roundAmount } from './numericInput';

export interface PortfolioSaleDraft {
  id: string;
  source: PortfolioTaxSale;
  reportCurrency: string;
  asset: '' | InvestmentOperation['asset'];
  acquiredOn: string;
  soldOn: string;
  acquisition: string;
  realisation: string;
  expenses: string;
  confirmed: boolean;
}

/** The reviewer typed a sale date outside the year of the report. */
export function isOutsideReportYear(draft: PortfolioSaleDraft): boolean {
  const soldOn = calendarDay(draft.soldOn);
  return soldOn !== null && soldOn.slice(0, 4) !== draft.source.date.slice(0, 4);
}

export function draftPortfolioSale(source: PortfolioTaxSale, reportCurrency: string, id: string): PortfolioSaleDraft {
  const usableMoney = source.currencyCode === 'EUR' && reportCurrency === 'EUR' && !source.feeConversionIncomplete;
  return { id, source, reportCurrency, asset: '', acquiredOn: '', soldOn: source.date.slice(0, 10),
    acquisition: usableMoney ? String(roundAmount(source.costBasis)) : '',
    realisation: usableMoney ? String(roundAmount(source.proceeds)) : '', expenses: '0', confirmed: false };
}

/** Article 50 corrections are outside the manual estimator's supported calculations. */
export function needsMonetaryCorrection(draft: PortfolioSaleDraft): boolean {
  if (draft.asset !== 'shares' || !calendarDay(draft.acquiredOn) || !calendarDay(draft.soldOn)) return false;
  const anniversary = new Date(`${draft.acquiredOn}T00:00:00Z`);
  const month = anniversary.getUTCMonth();
  anniversary.setUTCFullYear(anniversary.getUTCFullYear() + 2);
  if (anniversary.getUTCMonth() !== month) anniversary.setUTCDate(0);
  return draft.soldOn > anniversary.toISOString().slice(0, 10);
}

/** All rows must be reviewed; drafts never change the estimate. Amounts remain gross/net as
 * explicitly entered: the source's proceeds already include its sale fees.
 */
export function reviewedPortfolioOperations(drafts: readonly PortfolioSaleDraft[]): InvestmentOperation[] | null {
  if (!drafts.length) return null;
  const operations: InvestmentOperation[] = [];
  for (const draft of drafts) {
    const acquiredOn = calendarDay(draft.acquiredOn);
    const soldOn = calendarDay(draft.soldOn);
    if (!draft.confirmed || (draft.asset !== 'shares' && draft.asset !== 'etf') || !acquiredOn || !soldOn ||
      acquiredOn > soldOn || isOutsideReportYear(draft) || needsMonetaryCorrection(draft)) return null;
    const days = (Date.parse(soldOn) - Date.parse(acquiredOn)) / 86_400_000;
    const amounts = [draft.acquisition, draft.realisation, draft.expenses];
    if (days > INVESTMENT_TAX_LIMITS.days || amounts.some((value) => !value.trim() ||
      !Number.isFinite(Number(value)) || Number(value) < 0 || Number(value) > INVESTMENT_TAX_LIMITS.amount)) return null;
    operations.push({ asset: draft.asset, acquiredOn, soldOn, days, acquisition: Number(draft.acquisition),
      realisation: Number(draft.realisation), expenses: Number(draft.expenses) });
  }
  return operations;
}
