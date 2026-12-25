// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, test, vi } from "vitest";

import commonMessages from "../../messages/en/common.json";
import InstallmentPlanFormDialog, {
  type InstallmentPlanFormMode,
} from "./InstallmentPlanFormDialog";

const state = vi.hoisted(() => ({
  create: vi.fn(),
  update: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("@/lib/api/installment-plans/useInstallmentPlanMutations", () => ({
  useCreateInstallmentPlan: () => ({
    mutateAsync: state.create,
    isPending: false,
  }),
  useUpdateInstallmentPlan: () => ({
    mutateAsync: state.update,
    isPending: false,
  }),
}));
vi.mock("@/components/CategorySelect", () => ({ default: () => null }));
vi.mock("sonner", () => ({
  toast: { error: state.toastError, success: state.toastSuccess },
}));

afterEach(() => {
  cleanup();
  state.create.mockReset();
  state.update.mockReset();
  state.toastError.mockReset();
  state.toastSuccess.mockReset();
});

const createMode = { kind: "create", accountKey: 3, currency: "EUR" } as const;

function renderForm(mode: InstallmentPlanFormMode = createMode) {
  const onOpenChange = vi.fn();
  const dialog = (current: InstallmentPlanFormMode) => (
    <NextIntlClientProvider
      locale="en"
      messages={commonMessages}
      timeZone="UTC"
    >
      <InstallmentPlanFormDialog
        open
        onOpenChange={onOpenChange}
        mode={current}
        categories={[]}
      />
    </NextIntlClientProvider>
  );
  const view = render(dialog(mode));
  return {
    onOpenChange,
    refresh: (current: InstallmentPlanFormMode) =>
      view.rerender(dialog(current)),
  };
}

const cents = (text: string) =>
  Math.round(Number(text.replace(/[^\d.]/g, "")) * 100);

describe("InstallmentPlanFormDialog", () => {
  test("does not submit a total above the API limit", async () => {
    renderForm({
      ...createMode,
      draft: { description: "Purchase", totalAmount: 1_000_000_000.01, installmentCount: 3 },
    });
    await userEvent.click(screen.getByRole("button", { name: "Create plan" }));
    assert.ok(await screen.findByText("The total cannot exceed €1,000,000,000.00."));
    assert.equal(state.create.mock.calls.length, 0);
  });
  test("requires a cent per installment before creating a plan", async () => {
    const user = userEvent.setup();
    renderForm({
      ...createMode,
      draft: { description: "Phone", totalAmount: 0.02, installmentCount: 3 },
    });
    await user.click(screen.getByRole("button", { name: "Create plan" }));
    assert.ok(
      screen.getByText(
        "The total must allow at least €0.01 per installment.",
      ),
    );
    assert.equal(state.create.mock.calls.length, 0);
  });

  test.each([
    ["JPY", 2, "The total must allow at least ¥1 per installment."],
    ["KWD", 0.002, /The total must allow at least KWD\s0\.001 per installment\./],
  ])("requires the smallest amount of %s per installment", async (currency, totalAmount, message) => {
    renderForm({
      ...createMode,
      currency,
      draft: { description: "Phone", totalAmount, installmentCount: 3 },
    });
    await userEvent.click(screen.getByRole("button", { name: "Create plan" }));
    assert.ok(await screen.findByText(message));
    assert.equal(state.create.mock.calls.length, 0);
  });

  test("previews a dinar plan to the fils", () => {
    renderForm({
      ...createMode,
      currency: "KWD",
      draft: { description: "Phone", totalAmount: 100, installmentCount: 3 },
    });
    assert.match(screen.getByTestId("installment-preview").textContent ?? "", /33\.333.*33\.334/);
  });

  test("plans a total typed as a sum in the decimals of the card's currency", async () => {
    const user = userEvent.setup();
    state.create.mockResolvedValue({});
    renderForm({
      ...createMode,
      currency: "JPY",
      draft: { description: "Phone", installmentCount: 3 },
    });
    await user.type(screen.getByLabelText(/Total/), "1000/3");
    assert.ok(screen.getByText("= 333"));
    assert.match(screen.getByTestId("installment-preview").textContent ?? "", /111/);
    await user.click(screen.getByRole("button", { name: "Create plan" }));
    await waitFor(() => assert.equal(state.create.mock.calls.length, 1));
    assert.equal(state.create.mock.calls[0]![0].totalAmount, 333);
  });

  test("keeps all linked suggestion rows inside the schedule", async () => {
    const user = userEvent.setup();
    renderForm({
      ...createMode,
      draft: {
        description: "Phone",
        totalAmount: 100,
        installmentCount: 3,
        links: [{ transactionKey: 5, installmentNumber: 4 }],
      },
    });
    await user.click(screen.getByRole("button", { name: "Create plan" }));
    assert.ok(
      screen.getByText(
        "A detected transaction is installment 4, so the plan needs at least that many.",
      ),
    );
    assert.equal(state.create.mock.calls.length, 0);
  });

  test("renames a plan without overwriting a category changed elsewhere", async () => {
    const mode: InstallmentPlanFormMode = {
      kind: "edit",
      plan: {
        accountKey: 3,
        accountName: "Card",
        categoryKey: 4,
        currency: "EUR",
        description: "Phone",
        installmentCount: 3,
        installmentPlanKey: 9,
        nextInstallment: null,
        paidAmount: 0,
        paidCount: 0,
        purchaseDate: "2026-03-01",
        remainingAmount: 90,
        remainingCount: 3,
        totalAmount: 90,
        unmatchedCount: 0,
      },
    };
    const { refresh } = renderForm(mode);
    const user = userEvent.setup();
    const description = screen.getByLabelText(/Description/);
    await user.clear(description);
    await user.type(description, "Work phone");
    refresh({ ...mode, plan: { ...mode.plan, categoryKey: 7 } });
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      assert.deepEqual(state.update.mock.calls, [
        [{ installmentPlanKey: 9, description: "Work phone" }],
      ]),
    );
  });

  test("previews each installment so the installments sum exactly to the total", async () => {
    const user = userEvent.setup();
    renderForm();

    const preview = screen.getByTestId("installment-preview");
    assert.match(
      preview.textContent ?? "",
      /Enter the total and the number of installments/,
    );

    await user.type(screen.getByLabelText(/Total amount/), "100");
    await user.type(screen.getByLabelText(/Number of installments/), "3");

    const text = preview.textContent ?? "";
    const match =
      /(\d+) installments of (€[\d.,]+) and a last one of (€[\d.,]+)/.exec(
        text,
      );
    assert.ok(match, text);
    const [, regularCount, regular, last] = match;
    assert.equal(Number(regularCount), 2);
    assert.equal(regular, "€33.33");
    assert.equal(last, "€33.34");
    assert.equal(Number(regularCount) * cents(regular!) + cents(last!), 10000);
  });

  test("an even split shows one figure", async () => {
    const user = userEvent.setup();
    renderForm();

    await user.type(screen.getByLabelText(/Total amount/), "1200");
    await user.type(screen.getByLabelText(/Number of installments/), "12");

    assert.match(
      screen.getByTestId("installment-preview").textContent ?? "",
      /12 installments of €100\.00/,
    );
  });

  test("creates the plan with the typed figures, and refuses a count outside 2 to 120", async () => {
    const user = userEvent.setup();
    state.create.mockResolvedValue({ installmentPlanKey: 1 });
    const { onOpenChange } = renderForm();

    await user.type(screen.getByLabelText(/Description/), "Phone");
    const date = screen.getByLabelText(/Purchase date/);
    await user.clear(date);
    await user.type(date, "2026-10-02");
    await user.type(screen.getByLabelText(/Total amount/), "999.99");
    const count = screen.getByLabelText(/Number of installments/);
    await user.type(count, "121");
    await user.click(screen.getByRole("button", { name: "Create plan" }));

    assert.ok(screen.getByText("Enter a whole number from 2 to 120."));
    assert.equal(state.create.mock.calls.length, 0);

    await user.clear(count);
    await user.type(count, "7");
    await user.click(screen.getByRole("button", { name: "Create plan" }));

    assert.deepEqual(state.create.mock.calls, [
      [
        {
          accountKey: 3,
          description: "Phone",
          purchaseDate: "2026-10-02",
          totalAmount: 999.99,
          installmentCount: 7,
          categoryKey: null,
        },
      ],
    ]);
    assert.deepEqual(onOpenChange.mock.calls.at(-1), [false]);
  });
});
