// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { PortfolioTaxReviewFile } from '@wondermoney/shared/portfolio-tax-review';
import { ReactTranslationsProvider } from '@/lib/reactTranslations';
import PortfolioSalesReview from './PortfolioSalesReview';

afterEach(cleanup);
const report: PortfolioTaxReviewFile = {
  format: 'wondermoney-portfolio-tax-review', version: 1, year: 2026, reportCurrency: 'EUR',
  sales: [{ transactionKey: 10, portfolioKey: 2, symbol: 'EXAMPLE', portfolioName: 'Investments',
    date: '2026-03-10', holdingPeriodStart: '2025-01-01', quantity: 2,
    costBasis: 400, proceeds: 595, currencyCode: 'EUR', feeConversionIncomplete: false }],
};
const load = async (value: unknown = report) => {
  const file = new File([JSON.stringify(value)], 'sales.json', { type: 'application/json' });
  Object.assign(file, { text: () => Promise.resolve(JSON.stringify(value)) });
  await act(async () => fireEvent.change(screen.getByLabelText('Choose the portfolio tax-review file'), { target: { files: [file] } }));
};
const setup = () => {
  const apply = vi.fn();
  render(<ReactTranslationsProvider locale="en"><PortfolioSalesReview onApply={apply} /></ReactTranslationsProvider>);
  return apply;
};
const review = () => {
  fireEvent.change(screen.getByRole('combobox', { name: 'Asset' }), { target: { value: 'shares' } });
  fireEvent.change(screen.getByLabelText('Acquisition date of this lot'), { target: { value: '2025-01-01' } });
  fireEvent.click(screen.getByRole('checkbox', { name: /I verified/ }));
};
const applyButton = () => screen.getByRole('button', { name: 'Use reviewed rows in the estimate' });

it('keeps source sales outside the estimate until reviewed, then avoids a second fee deduction', async () => {
  const apply = setup();
  await load();
  expect(apply).not.toHaveBeenCalled();
  expect(applyButton().hasAttribute('disabled')).toBe(true);
  review();
  expect(applyButton().hasAttribute('disabled')).toBe(false);
  fireEvent.click(applyButton());
  expect(apply).toHaveBeenCalledOnce();
  expect(apply.mock.calls[0]).toEqual([[{ asset: 'shares', acquiredOn: '2025-01-01', soldOn: '2026-03-10',
    days: 433, acquisition: 400, realisation: 595, expenses: 0 }], true]);
  expect(screen.getByRole('status')).toBeTruthy();
});

it('allows corrected replacement but prevents appending a previously added sale', async () => {
  const apply = setup();
  await load(); review(); fireEvent.click(applyButton());
  await load(); review();
  fireEvent.click(screen.getByRole('checkbox', { name: /Replace the current sales/ }));
  expect(applyButton().hasAttribute('disabled')).toBe(true);
  expect(screen.getByRole('alert')).toBeTruthy();
  fireEvent.click(screen.getByRole('checkbox', { name: /Replace the current sales/ }));
  fireEvent.change(screen.getByLabelText('Reviewed sale proceeds (EUR)'), { target: { value: '600' } });
  expect(applyButton().hasAttribute('disabled')).toBe(true); // editing invalidates confirmation
  fireEvent.click(screen.getByRole('checkbox', { name: /I verified/ }));
  fireEvent.click(applyButton());
  expect(apply.mock.calls[1][0][0].realisation).toBe(600);
  expect(apply.mock.calls[1][1]).toBe(true);
});

it.each(['1.500', '1,500', '1 500'])('applies a typed %s as 1500', async (typed) => {
  const apply = setup();
  await load(); review();
  for (const name of [/Reviewed acquisition basis/, /Reviewed sale proceeds/, /Additional deductible sale costs/]) {
    fireEvent.change(screen.getByRole('spinbutton', { name }), { target: { value: typed } });
  }
  expect(applyButton().hasAttribute('disabled')).toBe(true); // editing invalidates confirmation
  fireEvent.click(screen.getByRole('checkbox', { name: /I verified/ }));
  fireEvent.click(applyButton());
  expect(apply.mock.calls[0][0][0]).toMatchObject({ acquisition: 1500, realisation: 1500, expenses: 1500 });
});

it.each(['', '-', '-1'])('holds a row back while an amount is %j', async (typed) => {
  setup(); await load();
  fireEvent.change(screen.getByRole('spinbutton', { name: /Reviewed sale proceeds/ }), { target: { value: typed } });
  review();
  expect(applyButton().hasAttribute('disabled')).toBe(true);
});

it('imports amounts to the cent, and leaving a field untouched keeps the confirmation', async () => {
  const apply = setup();
  await load({ ...report, sales: [{ ...report.sales[0], costBasis: 400.125, proceeds: 595.3333333 }] });
  const basis = screen.getByRole('spinbutton', { name: /Reviewed acquisition basis/ }) as HTMLInputElement;
  expect(basis.value).toBe('400.13');
  review();
  fireEvent.focus(basis); fireEvent.blur(basis);
  fireEvent.click(applyButton());
  expect(apply.mock.calls[0][0][0]).toMatchObject({ acquisition: 400.13, realisation: 595.33 });
});

it('requires reconciliation for missing currencies and omitted fees, and allows exclusion', async () => {
  const apply = setup();
  await load({ ...report, sales: [{ ...report.sales[0], currencyCode: null, feeConversionIncomplete: true, holdingPeriodStart: null }] });
  expect(screen.getByLabelText('Reviewed acquisition basis (EUR, purchase fees included)').getAttribute('value')).toBe('');
  review();
  expect(applyButton().hasAttribute('disabled')).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Exclude row' }));
  expect(screen.queryByRole('button', { name: 'Use reviewed rows in the estimate' })).toBeNull();
  expect(apply).not.toHaveBeenCalled();
});

it('splits a sale into separate unconfirmed lots without duplicating money', async () => {
  setup(); await load(); review();
  fireEvent.click(screen.getByRole('button', { name: 'Split into another lot' }));
  expect(screen.getAllByRole('checkbox', { name: /I verified/ }).every((item) => !(item as HTMLInputElement).checked)).toBe(true);
  const row = screen.getByRole('group', { name: 'Review row 2 · EXAMPLE' });
  expect((within(row).getByLabelText('Reviewed sale proceeds (EUR)') as HTMLInputElement).value).toBe('');
  expect(applyButton().hasAttribute('disabled')).toBe(true);
});

it('rejects malformed or wrong-year files without adding rows', async () => {
  const apply = setup(); await load({ ...report, year: 2025 });
  expect(screen.getByRole('alert')).toBeTruthy();
  expect(screen.queryByRole('combobox')).toBeNull();
  expect(apply).not.toHaveBeenCalled();
});

it('keeps the most recently selected file when reads finish out of order', async () => {
  setup();
  let resolveFirst: (text: string) => void = () => {};
  const file = new File(['first'], 'first.json');
  Object.assign(file, { text: () => new Promise<string>((resolve) => { resolveFirst = resolve; }) });
  fireEvent.change(screen.getByLabelText('Choose the portfolio tax-review file'), { target: { files: [file] } });
  await load({ ...report, sales: [{ ...report.sales[0], symbol: 'LATEST' }] });
  await act(async () => resolveFirst(JSON.stringify(report)));
  expect(screen.getByRole('group', { name: 'Review row 1 · LATEST' })).toBeTruthy();
  expect(screen.queryByRole('group', { name: 'Review row 1 · EXAMPLE' })).toBeNull();
});

it('explains why a share lot requiring monetary correction cannot be added', async () => {
  setup(); await load(); review();
  fireEvent.change(screen.getByLabelText('Acquisition date of this lot'), { target: { value: '2020-01-01' } });
  fireEvent.click(screen.getByRole('checkbox', { name: /I verified/ }));
  expect(screen.getByRole('alert')).toBeTruthy();
  expect(applyButton().hasAttribute('disabled')).toBe(true);
});

it.each(['pt', 'en', 'es', 'fr', 'de', 'it'] as const)('offers a local-file review and portfolio link in %s', (locale) => {
  render(<ReactTranslationsProvider locale={locale}><PortfolioSalesReview onApply={vi.fn()} /></ReactTranslationsProvider>);
  const fileInput = document.querySelector('input[type="file"]');
  expect(fileInput?.id).toBeTruthy();
  expect(screen.getByRole('link').getAttribute('href')).toBe(`https://app.wonder.money/${locale === 'fr' || locale === 'de' ? 'en' : locale}/portfolio`);
});
