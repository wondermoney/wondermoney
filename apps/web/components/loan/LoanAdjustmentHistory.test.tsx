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

import commonMessages from "../../messages/en/common.json";
import messages from "../../messages/en/loans.json";
import LoanAdjustmentHistory from "./LoanAdjustmentHistory";

const mock = vi.hoisted(() => ({
  remove: vi.fn(),
  refetch: vi.fn(),
  toastError: vi.fn(),
  state: {
    adjustments: [] as LoanAdjustment[],
    isError: false,
  },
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
  useLoanAdjustments: () => ({
    data: { adjustments: mock.state.adjustments },
    isLoading: false,
    isError: mock.state.isError,
    refetch: mock.refetch,
  }),
  useLoanAdjustmentMutations: () => ({
    remove: { mutateAsync: mock.remove, isPending: false },
  }),
}));
vi.mock("sonner", () => ({ toast: { error: mock.toastError } }));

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
const correction: LoanAdjustment = {
  loanAdjustmentKey: 3,
  type: "BALANCE_CORRECTION",
  effectiveDate: "2026-03-01T00:00:00.000Z",
  amount: 700,
  reason: "Lender statement",
};
const fee: LoanAdjustment = {
  loanAdjustmentKey: 4,
  type: "FEE",
  effectiveDate: "2026-04-01T00:00:00.000Z",
  amount: 25,
  reason: null,
};

function renderHistory(
  handlers = { onAdd: vi.fn(), onEdit: vi.fn() },
  status: LoanDetail["status"] = "ACTIVE",
) {
  render(
    <NextIntlClientProvider
      locale="en"
      messages={{ ...commonMessages, ...messages }}
    >
      <LoanAdjustmentHistory loan={{ ...loan, status }} {...handlers} />
    </NextIntlClientProvider>,
  );
  return handlers;
}

afterEach(() => {
  cleanup();
  mock.state.adjustments = [];
  mock.state.isError = false;
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it("shows each adjustment with what it does to the balance", () => {
  mock.state.adjustments = [correction, fee];
  renderHistory();

  const [first, second] = screen.getAllByRole("listitem");
  expect(first?.textContent).toContain("Correct balance");
  expect(first?.textContent).toContain("Lender statement");
  expect(first?.textContent).toMatch(/Set to.*700\.00/);
  expect(second?.textContent).toContain("Fee");
  expect(second?.textContent).toMatch(/\+.*25\.00/);
  expect(second?.textContent).toContain("Increases the balance by");
});

it("retries a failed adjustment history read", () => {
  mock.state.isError = true;
  renderHistory();

  expect(
    screen.getByText(messages.loans.detail.adjustment.loadError),
  ).toBeTruthy();
  fireEvent.click(
    screen.getByRole("button", { name: commonMessages["try-again"] }),
  );
  expect(mock.refetch).toHaveBeenCalledOnce();
});

it("opens an adjustment for editing and deletes one only after confirmation", async () => {
  mock.state.adjustments = [correction];
  const handlers = renderHistory();

  fireEvent.click(screen.getByRole("button", { name: "Edit adjustment" }));
  expect(handlers.onEdit).toHaveBeenCalledWith(correction);

  vi.stubGlobal("confirm", vi.fn().mockReturnValue(false));
  fireEvent.click(screen.getByRole("button", { name: "Delete adjustment" }));
  expect(mock.remove).not.toHaveBeenCalled();
  vi.stubGlobal("confirm", vi.fn().mockReturnValue(true));
  fireEvent.click(screen.getByRole("button", { name: "Delete adjustment" }));
  await waitFor(() => expect(mock.remove).toHaveBeenCalledWith(3));
});

it("says why an adjustment the balance needs cannot be deleted", async () => {
  mock.state.adjustments = [fee];
  mock.remove.mockRejectedValue(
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
  renderHistory();
  vi.stubGlobal("confirm", vi.fn().mockReturnValue(true));
  fireEvent.click(screen.getByRole("button", { name: "Delete adjustment" }));
  await waitFor(() =>
    expect(mock.toastError).toHaveBeenCalledWith(
      "Without this adjustment, the balance would fall below zero once repayments are counted. Change the repayments first.",
    ),
  );
});

it("invites the first adjustment when there is none", () => {
  const handlers = renderHistory();
  fireEvent.click(screen.getByRole("button", { name: "Add adjustment" }));
  expect(handlers.onAdd).toHaveBeenCalled();
});

it.each([
  ["CLOSED", [correction]],
  ["PAID_OFF", [correction]],
  ["CLOSED", []],
] as const)("offers no adding or editing on a %s loan, and keeps removing", (status, adjustments) => {
  mock.state.adjustments = [...adjustments];
  renderHistory(undefined, status);
  expect(screen.queryByRole("button", { name: "Add adjustment" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Edit adjustment" })).toBeNull();
  expect(
    screen.queryAllByRole("button", { name: "Delete adjustment" }),
  ).toHaveLength(adjustments.length);
});

it.each(["viewer", "loading"] as const)("only lists the adjustments while the reader is: %s", (access) => {
  household.access = access;
  mock.state.adjustments = [correction];
  renderHistory();
  expect(screen.getByRole("listitem")).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
});
