// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, beforeAll, test, vi } from "vitest";

import type { LoanDetail } from "@/lib/api/loan/types";
import type { ManualAsset } from "@/lib/api/manual-asset/types";
import { manualAsset } from "@/lib/manual-assets/asset-fixture";

import deLoans from "../../messages/de/loans.json";
import enCommon from "../../messages/en/common.json";
import enLoans from "../../messages/en/loans.json";
import esLoans from "../../messages/es/loans.json";
import frLoans from "../../messages/fr/loans.json";
import itLoans from "../../messages/it/loans.json";
import ptLoans from "../../messages/pt/loans.json";
import LoanFormDrawer from "./LoanFormDrawer";

const state = vi.hoisted(() => ({
  assets: [] as ManualAsset[],
  create: vi.fn(),
  update: vi.fn(),
  onOpenChange: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("@/lib/api/account/useCurrencies", () => ({
  default: () => ({
    data: {
      currencies: [
        { currencyKey: 1, code: "CHF", description: "Swiss franc" },
        { currencyKey: 151, code: "EUR", description: "Euro" },
      ],
    },
  }),
}));
vi.mock("@/lib/api/net-worth/useNetWorth", () => ({
  default: () => ({ data: { netWorth: { currencyCode: "EUR" } } }),
}));
vi.mock("@/lib/api/manual-asset/useManualAssets", () => ({
  default: () => ({ data: { assets: state.assets } }),
}));
vi.mock("@/lib/api/loan/useCreateLoan", () => ({
  default: () => ({ mutateAsync: state.create, isPending: false }),
}));
vi.mock("@/lib/api/loan/useUpdateLoan", () => ({
  default: () => ({ mutateAsync: state.update, isPending: false }),
}));
vi.mock("sonner", () => ({ toast: { error: state.toastError } }));
vi.mock("@/components/ui/dialog-responsive", () => ({
  DrawerDialog: ({
    children,
    footer,
  }: {
    children: ReactNode;
    footer: ReactNode;
  }) => (
    <div>
      {children}
      {footer}
    </div>
  ),
}));

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});

afterEach(() => {
  cleanup();
  state.assets = [];
  for (const mock of [state.create, state.update, state.onOpenChange, state.toastError])
    mock.mockReset();
});

const m = enLoans.loans;

const home = manualAsset({ manualAssetKey: 7, name: "Family home" });
const car = manualAsset({ manualAssetKey: 8, name: "Car", kind: "vehicle" });
const soldFlat = manualAsset({
  manualAssetKey: 9,
  name: "Sold flat",
  archived: true,
  archivedAt: "2026-05-01T00:00:00.000Z",
  value: null,
  valueInUserCurrency: null,
});

const mortgage: LoanDetail = {
  currency: { code: "EUR", currencyKey: 151 },
  includeInNetWorth: true,
  loanKey: 5,
  name: "Home loan",
  openingBalanceDate: "2026-01-01",
  openingPrincipalBalance: 200_000,
  outstandingPrincipal: 180_000,
  securedAsset: {
    key: 7,
    name: "Family home",
    currency: "EUR",
    value: 250_000,
  },
  status: "ACTIVE",
  type: "MORTGAGE",
};

function renderForm(loan?: LoanDetail, locale = "en", loans: typeof enLoans = enLoans) {
  render(
    <NextIntlClientProvider locale={locale} messages={{ ...enCommon, ...loans }}>
      <LoanFormDrawer open onOpenChange={state.onOpenChange} loan={loan} />
    </NextIntlClientProvider>,
  );
}

async function optionsOf(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByLabelText(m.fields.securedAsset));
  return (await screen.findAllByRole("option")).map(
    (option) => option.textContent,
  );
}

test("a new loan can be secured against an asset still held, and sends its key", async () => {
  state.assets = [home, car, soldFlat];
  state.create.mockResolvedValue({});
  const user = userEvent.setup();
  renderForm();

  await user.type(screen.getByLabelText(m.fields.name), "Home loan");
  await user.type(screen.getByLabelText(m.fields.lender), "Test Bank");
  // An archived asset is not offered for a new link.
  assert.deepEqual(await optionsOf(user), [
    m.fields.securedAssetNone,
    "Family home",
    "Car",
  ]);
  await user.click(screen.getByRole("option", { name: "Family home" }));
  await user.click(screen.getByRole("button", { name: m.actions.add }));

  await waitFor(() => assert.equal(state.create.mock.calls.length, 1));
  assert.equal(state.create.mock.calls[0][0].providerName, "Test Bank");
  assert.equal(state.create.mock.calls[0][0].securedAssetKey, 7);
  assert.equal(state.create.mock.calls[0][0].currencyKey, 151);
});

test("a new loan secured against nothing does not send the field", async () => {
  state.assets = [home];
  state.create.mockResolvedValue({});
  const user = userEvent.setup();
  renderForm();

  await user.type(screen.getByLabelText(m.fields.name), "Holiday loan");
  await user.click(screen.getByRole("button", { name: m.actions.add }));

  await waitFor(() => assert.equal(state.create.mock.calls.length, 1));
  assert.equal("securedAssetKey" in state.create.mock.calls[0][0], false);
  assert.equal("paymentDayOfMonth" in state.create.mock.calls[0][0], false);
});

test("clearing the asset on an edit unlinks it with null", async () => {
  state.assets = [home, car];
  state.update.mockResolvedValue({});
  const user = userEvent.setup();
  renderForm(mortgage);

  await optionsOf(user);
  await user.click(
    screen.getByRole("option", { name: m.fields.securedAssetNone }),
  );
  await user.click(screen.getByRole("button", { name: m.actions.save }));

  await waitFor(() => assert.equal(state.update.mock.calls.length, 1));
  const { loanId, payload } = state.update.mock.calls[0][0];
  assert.equal(loanId, 5);
  assert.equal(payload.securedAssetKey, null);
});

test("keeps a loan rename through refresh without reverting the refreshed balance", async () => {
  state.update.mockResolvedValue({});
  const user = userEvent.setup();
  const drawer = (loan: LoanDetail) => (
    <NextIntlClientProvider locale="en" messages={{ ...enCommon, ...enLoans }}>
      <LoanFormDrawer open onOpenChange={state.onOpenChange} loan={loan} />
    </NextIntlClientProvider>
  );
  const view = render(drawer(mortgage));
  const name = screen.getByLabelText(m.fields.name);
  await user.clear(name);
  await user.type(name, "House loan");
  view.rerender(drawer({ ...mortgage, openingPrincipalBalance: 210_000 }));
  await user.click(screen.getByRole("button", { name: m.actions.save }));

  await waitFor(() => assert.deepEqual(state.update.mock.calls, [
    [{ loanId: 5, payload: { name: "House loan" } }],
  ]));
});

test("renaming a loan preserves its recorded maturity and payment schedule", async () => {
  state.update.mockResolvedValue({});
  const user = userEvent.setup();
  renderForm({ ...mortgage, termMonths: 120, maturityDate: "2035-09-10", paymentDayOfMonth: 23 });
  assert.ok(screen.getByText(`${m.fields.maturity} Sep 10, 2035`));

  const name = screen.getByLabelText(m.fields.name);
  await user.clear(name);
  await user.type(name, "Renamed mortgage");
  await user.click(screen.getByRole("button", { name: m.actions.save }));

  await waitFor(() => assert.equal(state.update.mock.calls.length, 1));
  assert.equal(Object.hasOwn(state.update.mock.calls[0][0].payload, "maturityDate"), false);
  assert.equal(Object.hasOwn(state.update.mock.calls[0][0].payload, "paymentDayOfMonth"), false);
});

test("an edit sends a new asset, and leaves an untouched link alone", async () => {
  state.assets = [home, car];
  state.update.mockResolvedValue({});
  const user = userEvent.setup();
  renderForm(mortgage);

  await user.click(screen.getByRole("button", { name: m.actions.save }));
  await waitFor(() => assert.equal(state.update.mock.calls.length, 1));
  assert.equal(
    "securedAssetKey" in state.update.mock.calls[0][0].payload,
    false,
  );

  await optionsOf(user);
  await user.click(screen.getByRole("option", { name: "Car" }));
  await user.click(screen.getByRole("button", { name: m.actions.save }));
  await waitFor(() => assert.equal(state.update.mock.calls.length, 2));
  assert.equal(state.update.mock.calls[1][0].payload.securedAssetKey, 8);
});

test("the asset a loan is secured against stays offered once it is archived", async () => {
  state.assets = [home, soldFlat];
  const user = userEvent.setup();
  renderForm({
    ...mortgage,
    securedAsset: { key: 9, name: "Sold flat", currency: "EUR", value: null },
  });

  assert.deepEqual(await optionsOf(user), [
    m.fields.securedAssetNone,
    "Family home",
    "Sold flat",
  ]);
});

test("editing a loan keeps its currency when the household uses another one", async () => {
  state.update.mockResolvedValue({});
  const user = userEvent.setup();
  renderForm({ ...mortgage, currency: { code: "CHF", currencyKey: 1 } });
  assert.equal(screen.getByRole("combobox", { name: m.fields.currency }).textContent, "CHF");
  await user.click(screen.getByRole("button", { name: m.actions.save }));
  await waitFor(() => assert.equal(state.update.mock.calls.length, 1));
  assert.equal(Object.hasOwn(state.update.mock.calls[0][0].payload, "currencyKey"), false);
});

test("a fractional loan term asks for a positive whole number of months", async () => {
  renderForm({ ...mortgage, termMonths: 1.5 });
  const input = screen.getByLabelText<HTMLInputElement>(m.fields.termMonths);
  assert.ok(input.form);
  fireEvent.submit(input.form);
  await screen.findByText(m.validation.validTerm);
  assert.equal(state.update.mock.calls.length, 0);
});

test("a one-month term from January 31 matures on the last day of February", async () => {
  const user = userEvent.setup();
  renderForm({ ...mortgage, openingBalanceDate: "2028-01-31" });
  await user.type(screen.getByLabelText(m.fields.termMonths), "1");
  assert.ok(screen.getByText(`${m.fields.maturity} Feb 29, 2028`));
  await user.click(screen.getByRole("button", { name: m.actions.save }));

  await waitFor(() => assert.equal(state.update.mock.calls.length, 1));
  assert.equal(state.update.mock.calls[0][0].payload.maturityDate, "2028-02-29");
});

test("erasing a lender clears only the provider", async () => {
  const user = userEvent.setup();
  renderForm({ ...mortgage, providerName: "Example Bank" });
  await user.clear(screen.getByLabelText(m.fields.lender));
  await user.click(screen.getByRole("button", { name: m.actions.save }));

  await waitFor(() => assert.equal(state.update.mock.calls.length, 1));
  assert.deepEqual(state.update.mock.calls[0][0].payload, { providerName: "" });
});

test("erasing loan notes sends an explicit clear in the edit", async () => {
  const user = userEvent.setup();
  renderForm({ ...mortgage, notes: "Old instructions" });
  await user.clear(screen.getByLabelText(m.fields.notes));
  await user.click(screen.getByRole("button", { name: m.actions.save }));

  await waitFor(() => assert.equal(state.update.mock.calls.length, 1));
  assert.deepEqual(state.update.mock.calls[0][0].payload, { notes: "" });
});

test("the base interest rate rounds a half basis point like a rate change", async () => {
  const user = userEvent.setup();
  renderForm(mortgage);
  await user.type(screen.getByLabelText(m.fields.interestRate), "1.005");
  await user.click(screen.getByRole("button", { name: m.actions.save }));

  await waitFor(() => assert.equal(state.update.mock.calls.length, 1));
  assert.equal(state.update.mock.calls[0][0].payload.annualInterestRateBps, 101);
});

test("a rate out of range is named in the app's own words", async () => {
  const user = userEvent.setup();
  renderForm(mortgage);
  await user.type(screen.getByLabelText(m.fields.interestRate), "101");
  await user.click(screen.getByRole("button", { name: m.actions.save }));

  await screen.findByText(m.validation.validRate);
  assert.equal(state.update.mock.calls.length, 0);
});

test("sends the monthly payment day separately from the loan term", async () => {
  const user = userEvent.setup();
  renderForm();
  await user.type(screen.getByLabelText(m.fields.name), "Car loan");
  await user.type(screen.getByLabelText("Payment day"), "31");
  await user.click(screen.getByRole("button", { name: m.actions.add }));
  await waitFor(() => assert.equal(state.create.mock.calls.length, 1));
  assert.equal(state.create.mock.calls[0][0].paymentDayOfMonth, 31);
  assert.equal(state.create.mock.calls[0][0].firstPaymentDate, undefined);
});

test("adds a day to an existing loan without changing its first payment or maturity", async () => {
  const user = userEvent.setup();
  renderForm({ ...mortgage, firstPaymentDate: "2026-03-01", termMonths: 120 });
  await user.type(screen.getByLabelText("Payment day"), "29");
  await user.click(screen.getByRole("button", { name: m.actions.save }));
  await waitFor(() => assert.deepEqual(state.update.mock.calls, [
    [{ loanId: 5, payload: { paymentDayOfMonth: 29 } }],
  ]));
});

test("a saved payment day must stay a whole day from 1 to 31", async () => {
  const user = userEvent.setup();
  renderForm({ ...mortgage, paymentDayOfMonth: 30 });
  const input = screen.getByLabelText<HTMLInputElement>("Payment day");
  assert.equal(input.value, "30");
  for (const value of ["", "0", "32", "1.5", "1e1"]) {
    await user.clear(input);
    if (value) await user.type(input, value);
    await user.click(screen.getByRole("button", { name: m.actions.save }));
    await screen.findByText("Enter a whole number from 1 to 31.");
    assert.equal(state.update.mock.calls.length, 0);
  }
});

const LOCALES: [string, typeof enLoans][] = [
  ["en", enLoans],
  ["pt", ptLoans],
  ["es", esLoans],
  ["fr", frLoans],
  ["de", deLoans],
  ["it", itLoans],
];

test.each(LOCALES)("says in %s why a principal below what was repaid is refused, and keeps the form", async (locale, localized) => {
  const { actions, errors, fields } = localized.loans;
  state.update.mockRejectedValue(
    Object.assign(new Error("400"), {
      response: {
        status: 400,
        data: {
          code: "loan_balance_below_zero",
          message: "principalAmount exceeds outstanding principal",
        },
      },
    }),
  );
  const user = userEvent.setup();
  renderForm(mortgage, locale, localized);
  const principal = screen.getByLabelText<HTMLInputElement>(fields.principal);
  await user.clear(principal);
  await user.type(principal, "100");
  await user.click(screen.getByRole("button", { name: actions.save }));

  await waitFor(() => assert.deepEqual(state.toastError.mock.calls, [[errors.belowZero]]));
  assert.equal(principal.value, "100");
  assert.equal(state.onOpenChange.mock.calls.length, 0);
});
