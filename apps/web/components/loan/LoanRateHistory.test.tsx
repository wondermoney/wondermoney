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

import type { LoanDetail, LoanRatePeriod } from "@/lib/api/loan/types";

import deLoans from "../../messages/de/loans.json";
import common from "../../messages/en/common.json";
import loans from "../../messages/en/loans.json";
import esLoans from "../../messages/es/loans.json";
import frLoans from "../../messages/fr/loans.json";
import itLoans from "../../messages/it/loans.json";
import ptLoans from "../../messages/pt/loans.json";
import LoanRateHistory from "./LoanRateHistory";

const mock = vi.hoisted(() => ({
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  toastError: vi.fn(),
  refetch: vi.fn(),
  failed: false,
  periods: [] as LoanRatePeriod[],
}));
const household = vi.hoisted(() => ({
  access: "writer" as "writer" | "viewer" | "loading",
}));
vi.mock("@/lib/household/useHouseholdWriteAccess", () => ({
  useHouseholdWriteAccess: () => ({
    viewer: household.access === "viewer",
    canWrite: household.access === "writer",
    checking: household.access === "loading",
  }),
}));
afterEach(() => {
  household.access = "writer";
});

vi.mock("@/lib/api/loan/useLoanHistory", () => ({
  useLoanRatePeriods: () => ({
    data: mock.failed ? undefined : { ratePeriods: mock.periods },
    isLoading: false,
    isError: mock.failed,
    refetch: mock.refetch,
  }),
  useLoanRateMutations: () => ({
    create: { mutateAsync: mock.create, isPending: false },
    update: { mutateAsync: mock.update, isPending: false },
    remove: { mutateAsync: mock.remove, isPending: false },
  }),
}));
vi.mock("sonner", () => ({ toast: { error: mock.toastError } }));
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

const loan: LoanDetail = {
  currency: { code: "EUR", currencyKey: 1 },
  includeInNetWorth: true,
  initialAnnualInterestRateBps: 300,
  loanKey: 5,
  name: "Home loan",
  openingPrincipalBalance: 1000,
  outstandingPrincipal: 1000,
  rateType: "VARIABLE",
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

/** A refusal as the API sends it. */
const refusal = (status: number, code: string, message: string) =>
  Object.assign(new Error(`${status}`), {
    response: { status, data: { code, message } },
  });
const API_TEXT = "A rate period already exists for this effective date";

function renderHistory(
  locale = "en",
  status: LoanDetail["status"] = "ACTIVE",
  localized: typeof loans = loans,
) {
  render(
    <NextIntlClientProvider
      locale={locale}
      messages={{ ...common, ...localized }}
    >
      <LoanRateHistory loan={{ ...loan, status }} />
    </NextIntlClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  mock.periods = [];
  mock.failed = false;
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it("adds a rate change, reading a localized percentage as basis points", async () => {
  renderHistory("pt");
  expect(screen.getByText(/No rate changes yet: 3%/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Pick a date"), {
    target: { value: "2026-06-01" },
  });
  fireEvent.change(screen.getByLabelText(/Annual interest rate/), {
    target: { value: "3,75" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Add rate change" }));

  await waitFor(() =>
    expect(mock.create).toHaveBeenCalledWith({
      effectiveDate: "2026-06-01",
      annualInterestRateBps: 375,
    }),
  );
});

it("rounds a half basis point up from the typed decimal", async () => {
  renderHistory("pt");
  fireEvent.change(screen.getByLabelText("Pick a date"), {
    target: { value: "2026-06-01" },
  });
  fireEvent.change(screen.getByLabelText(/Annual interest rate/), {
    target: { value: "1,005" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Add rate change" }));

  await waitFor(() =>
    expect(mock.create).toHaveBeenCalledWith({
      effectiveDate: "2026-06-01",
      annualInterestRateBps: 101,
    }),
  );
});

it("refuses a rate change without a date or with a rate over 100%", async () => {
  renderHistory();
  fireEvent.change(screen.getByLabelText(/Annual interest rate/), {
    target: { value: "101" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Add rate change" }));

  expect(
    await screen.findByText("Pick the date it takes effect."),
  ).toBeTruthy();
  expect(screen.getByText("Rate must be between 0 and 100%.")).toBeTruthy();
  expect(mock.create).not.toHaveBeenCalled();
});

it("edits a listed rate change and passes on what a server without the code says", async () => {
  mock.periods = [
    {
      loanRatePeriodKey: 9,
      effectiveDate: "2026-01-01T00:00:00.000Z",
      annualInterestRateBps: 425,
    },
  ];
  mock.update.mockRejectedValue(refusal(409, "conflict", API_TEXT));
  renderHistory();
  expect(screen.getByRole("listitem").textContent).toMatch(/4\.25%/);

  fireEvent.click(screen.getByRole("button", { name: "Edit rate change" }));
  expect((screen.getByLabelText("Pick a date") as HTMLInputElement).value).toBe(
    "2026-01-01",
  );
  fireEvent.change(screen.getByLabelText(/Annual interest rate/), {
    target: { value: "4.5" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save rate change" }));

  await waitFor(() =>
    expect(mock.update).toHaveBeenCalledWith({
      key: 9,
      body: { annualInterestRateBps: 450 },
    }),
  );
  await waitFor(() =>
    expect(mock.toastError).toHaveBeenCalledWith(API_TEXT),
  );
});

it("deletes a rate change only after confirmation", async () => {
  mock.periods = [
    {
      loanRatePeriodKey: 9,
      effectiveDate: "2026-01-01T00:00:00.000Z",
      annualInterestRateBps: 425,
    },
  ];
  renderHistory();
  vi.stubGlobal("confirm", vi.fn().mockReturnValue(false));
  fireEvent.click(screen.getByRole("button", { name: "Delete rate change" }));
  expect(mock.remove).not.toHaveBeenCalled();
  vi.stubGlobal("confirm", vi.fn().mockReturnValue(true));
  fireEvent.click(screen.getByRole("button", { name: "Delete rate change" }));
  await waitFor(() => expect(mock.remove).toHaveBeenCalledWith(9));
});

it("can retry loading rate changes without clearing the rate draft", () => {
  mock.failed = true;
  renderHistory();
  const rate = screen.getByLabelText<HTMLInputElement>(/Annual interest rate/);
  fireEvent.change(rate, { target: { value: "3.75" } });
  fireEvent.click(screen.getByRole("button", { name: common["try-again"] }));

  expect(mock.refetch).toHaveBeenCalledOnce();
  expect(rate.value).toBe("3.75");
});

const period: LoanRatePeriod = {
  loanRatePeriodKey: 9,
  effectiveDate: "2026-01-01T00:00:00.000Z",
  annualInterestRateBps: 425,
};

it.each(["CLOSED", "PAID_OFF"] as const)("offers no adding or editing on a %s loan, and keeps the list and removing", (status) => {
  mock.periods = [period];
  renderHistory("en", status);
  expect(screen.getByRole("listitem").textContent).toMatch(/4\.25%/);
  expect(screen.queryByRole("button", { name: "Add rate change" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Edit rate change" })).toBeNull();
  expect(screen.getByRole("button", { name: "Delete rate change" })).toBeTruthy();
});

it("says the loan is closed when it was closed after the page loaded", async () => {
  mock.periods = [period];
  mock.update.mockRejectedValue(refusal(409, "loan_closed", "Cannot modify"));
  renderHistory();
  fireEvent.click(screen.getByRole("button", { name: "Edit rate change" }));
  fireEvent.change(screen.getByLabelText(/Annual interest rate/), {
    target: { value: "4.5" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save rate change" }));
  await waitFor(() =>
    expect(mock.toastError).toHaveBeenCalledWith(loans.loans.detail.loanClosed),
  );
});

it.each(LOCALES)(
  "says in %s that a date already has a rate, and keeps what was typed",
  async (locale, localized) => {
    const { rateHistory } = localized.loans.detail;
    const error = refusal(409, "loan_rate_date_taken", API_TEXT);
    mock.periods = [period];
    mock.create.mockRejectedValue(error);
    mock.update.mockRejectedValue(error);
    renderHistory(locale, "ACTIVE", localized);
    const rate = screen.getByLabelText<HTMLInputElement>(
      new RegExp(rateHistory.apr.replace(/[()]/g, "\\$&")),
    );
    fireEvent.change(screen.getByLabelText("Pick a date"), {
      target: { value: "2026-01-01" },
    });
    fireEvent.change(rate, { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: rateHistory.add }));
    await waitFor(() => expect(mock.toastError).toHaveBeenCalledTimes(1));
    expect(rate.value).toBe("3");

    fireEvent.click(screen.getByRole("button", { name: rateHistory.edit }));
    fireEvent.change(rate, { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: rateHistory.save }));
    await waitFor(() => expect(mock.toastError).toHaveBeenCalledTimes(2));
    expect(mock.toastError.mock.calls).toEqual([
      [rateHistory.dateTaken],
      [rateHistory.dateTaken],
    ]);
  },
);

it("sends only the date when only the date was changed, and nothing when nothing was", async () => {
  mock.periods = [period];
  renderHistory();
  const save = () =>
    fireEvent.click(screen.getByRole("button", { name: "Save rate change" }));
  fireEvent.click(screen.getByRole("button", { name: "Edit rate change" }));
  save();
  await waitFor(() =>
    expect(screen.queryByRole("button", { name: "Save rate change" })).toBeNull(),
  );
  expect(mock.update).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "Edit rate change" }));
  fireEvent.change(screen.getByLabelText("Pick a date"), {
    target: { value: "2026-02-01" },
  });
  save();
  await waitFor(() =>
    expect(mock.update.mock.calls).toEqual([
      [{ key: 9, body: { effectiveDate: "2026-02-01" } }],
    ]),
  );
});

it.each(["viewer", "loading"] as const)("only lists the rate changes while the reader is: %s", (access) => {
  household.access = access;
  mock.periods = [period];
  renderHistory();
  expect(screen.getByRole("listitem").textContent).toMatch(/4\.25%/);
  expect(screen.queryByRole("button")).toBeNull();
  expect(screen.queryByRole("textbox")).toBeNull();
});
