// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, it, vi } from "vitest";

import type { LoanAdjustment, LoanDetail } from "@/lib/api/loan/types";

import deLoans from "../../messages/de/loans.json";
import common from "../../messages/en/common.json";
import loans from "../../messages/en/loans.json";
import esLoans from "../../messages/es/loans.json";
import frLoans from "../../messages/fr/loans.json";
import itLoans from "../../messages/it/loans.json";
import ptLoans from "../../messages/pt/loans.json";
import LoanAdjustmentDialog from "./LoanAdjustmentDialog";

const mock = vi.hoisted(() => ({
  create: vi.fn(),
  update: vi.fn(),
  toastError: vi.fn(),
}));
vi.mock("@/lib/api/loan/useLoanHistory", () => ({
  useLoanAdjustmentMutations: () => ({
    create: { mutateAsync: mock.create, isPending: false },
    update: { mutateAsync: mock.update, isPending: false },
    remove: { mutateAsync: vi.fn(), isPending: false },
  }),
}));
vi.mock("sonner", () => ({ toast: { error: mock.toastError } }));
vi.mock("@/components/ui/dialog-responsive", () => ({
  DrawerDialog: ({
    children,
    footer,
  }: {
    children: React.ReactNode;
    footer: React.ReactNode;
  }) => (
    <div>
      {children}
      {footer}
    </div>
  ),
}));
// The calendar popover is the date picker's own concern; a text box stands in for it.
vi.mock("@/components/ui/DatePicker", () => ({
  default: ({
    value,
    onSelect,
  }: {
    value?: Date;
    onSelect: (date: Date | undefined) => void;
  }) => (
    <input
      aria-label="Pick a date"
      value={
        value
          ? `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`
          : ""
      }
      onChange={(event) => {
        const [year, month, day] = event.target.value.split("-").map(Number);
        onSelect(new Date(year, month - 1, day));
      }}
    />
  ),
}));

const messages = {
  ...common,
  ...loans,
  "demo-read-only-title": "Read-only demo",
  "demo-read-only-description": "Changes are off.",
};
const loan: LoanDetail = {
  currency: { code: "EUR", currencyKey: 1 },
  includeInNetWorth: true,
  loanKey: 5,
  name: "Home loan",
  openingPrincipalBalance: 1000,
  outstandingPrincipal: 1000,
  securedAsset: null,
  status: "ACTIVE",
  type: "MORTGAGE",
};

const LOCALES: [string, typeof loans][] = [
  ["en", loans],
  ["pt", ptLoans],
  ["es", esLoans],
  ["fr", frLoans],
  ["de", deLoans],
  ["it", itLoans],
];

function renderDialog(
  adjustment?: LoanAdjustment,
  locale = "en",
  localized: typeof loans = loans,
) {
  render(
    <NextIntlClientProvider
      locale={locale}
      messages={{ ...messages, ...localized }}
    >
      <LoanAdjustmentDialog
        open
        onOpenChange={() => {}}
        loan={loan}
        adjustment={adjustment}
      />
    </NextIntlClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("records a correction of the balance to zero on the chosen date", async () => {
  renderDialog();
  fireEvent.change(screen.getByLabelText("Pick a date"), {
    target: { value: "2026-04-03" },
  });
  fireEvent.change(screen.getByLabelText(/Balance on this date/), {
    target: { value: "0" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Add adjustment" }));

  await waitFor(() =>
    expect(mock.create).toHaveBeenCalledWith({
      type: "BALANCE_CORRECTION",
      effectiveDate: "2026-04-03",
      amount: 0,
      reason: null,
    }),
  );
});

it("refuses a zero amount for a change that is not a correction", async () => {
  renderDialog({
    loanAdjustmentKey: 8,
    type: "FEE",
    effectiveDate: "2026-01-01T00:00:00.000Z",
    amount: 12,
    reason: "Old",
  });
  fireEvent.change(screen.getByLabelText(/^Amount/), {
    target: { value: "0" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save adjustment" }));

  expect(
    await screen.findByText("Enter an amount greater than zero."),
  ).toBeTruthy();
  expect(mock.update).not.toHaveBeenCalled();
});

it("edits an adjustment, reading the amount in the reader's locale", async () => {
  renderDialog(
    {
      loanAdjustmentKey: 8,
      type: "FEE",
      effectiveDate: "2026-01-01T00:00:00.000Z",
      amount: 12,
      reason: "Old",
    },
    "pt",
  );
  expect((screen.getByLabelText("Pick a date") as HTMLInputElement).value).toBe(
    "2026-01-01",
  );
  fireEvent.change(screen.getByLabelText(/^Amount/), {
    target: { value: "1.234,5" },
  });
  fireEvent.change(screen.getByLabelText("Reason (optional)"), {
    target: { value: "  " },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save adjustment" }));

  await waitFor(() =>
    expect(mock.update).toHaveBeenCalledWith({
      key: 8,
      body: {
        type: "FEE",
        amount: 1234.5,
        reason: null,
      },
    }),
  );
});

/** A refusal as the API sends it. */
const refusal = (status: number, code: string, message: string) =>
  Object.assign(new Error(`${status}`), {
    response: { status, data: { code, message } },
  });

it.each([
  [400, "bad_request", "API unavailable"],
  [403, "demo_read_only", "Read-only demo"],
  [
    409,
    "loan_closed",
    "This loan is closed or paid off. Reopen it to make changes.",
  ],
])("says why a save failed (%s %s)", async (status, code, message) => {
  mock.create.mockRejectedValue(refusal(status, code, "API unavailable"));
  renderDialog();
  fireEvent.change(screen.getByLabelText(/Balance on this date/), {
    target: { value: "500" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Add adjustment" }));

  await waitFor(() => expect(mock.toastError).toHaveBeenCalled());
  expect(mock.toastError.mock.calls[0]?.[0]).toBe(message);
});

it.each(LOCALES)(
  "says in %s that an added or edited adjustment would take the balance below zero",
  async (locale, localized) => {
    const error = refusal(
      400,
      "loan_balance_below_zero",
      "principalAmount exceeds outstanding principal",
    );
    const { adjustment } = localized.loans.detail;
    mock.create.mockRejectedValue(error);
    mock.update.mockRejectedValue(error);
    renderDialog(undefined, locale, localized);
    fireEvent.change(screen.getByLabelText(new RegExp(adjustment.balanceAmount)), {
      target: { value: "500" },
    });
    fireEvent.click(screen.getByRole("button", { name: adjustment.add }));
    await waitFor(() => expect(mock.toastError).toHaveBeenCalledTimes(1));

    cleanup();
    renderDialog(
      {
        loanAdjustmentKey: 8,
        type: "FEE",
        effectiveDate: "2026-01-01T00:00:00.000Z",
        amount: 12,
        reason: null,
      },
      locale,
      localized,
    );
    fireEvent.change(
      screen.getByLabelText(new RegExp(`^${adjustment.amount}`)),
      { target: { value: "15" } },
    );
    fireEvent.click(screen.getByRole("button", { name: adjustment.save }));
    await waitFor(() => expect(mock.toastError).toHaveBeenCalledTimes(2));

    expect(mock.toastError.mock.calls).toEqual([
      [adjustment.belowZero],
      [adjustment.belowZero],
    ]);
  },
);

it("sends of an edit only what was changed, an amount with its type", async () => {
  const fee: LoanAdjustment = {
    loanAdjustmentKey: 8,
    type: "FEE",
    effectiveDate: "2026-01-01T00:00:00.000Z",
    amount: 12,
    reason: "Old",
  };
  const save = () =>
    fireEvent.click(screen.getByRole("button", { name: "Save adjustment" }));
  const change = (label: string | RegExp, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });

  renderDialog(fee);
  change("Pick a date", "2026-01-05");
  // It may have arrived, so the same save and a date put back are sent.
  mock.update.mockRejectedValueOnce(new Error("Network Error"));
  save();
  await waitFor(() => expect(mock.toastError).toHaveBeenCalledOnce());
  change("Pick a date", "2026-01-01");
  save();
  await waitFor(() => expect(mock.update).toHaveBeenCalledTimes(2));

  cleanup();
  renderDialog(fee);
  change(/^Amount/, "15");
  save();
  await waitFor(() => expect(mock.update).toHaveBeenCalledTimes(3));
  expect(mock.update.mock.calls.map(([request]) => request.body)).toEqual([
    { effectiveDate: "2026-01-05" },
    { effectiveDate: "2026-01-01" },
    { type: "FEE", amount: 15 },
  ]);
});
