// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, test, vi } from "vitest";

import type { Installment } from "@/lib/api/installment-plans/types";

import messages from "../../messages/en/common.json";
import InstallmentLinkDialog from "./InstallmentLinkDialog";

const state = vi.hoisted(() => ({ refetch: vi.fn() }));
vi.mock("@/lib/api/account/useTransactions", () => ({
  default: () => ({ isError: true, isLoading: false, refetch: state.refetch }),
}));
vi.mock("@/lib/api/installment-plans/useInstallmentPlanMutations", () => ({
  useLinkInstallment: () => ({ isPending: false, mutateAsync: vi.fn() }),
}));

afterEach(cleanup);

test("retries a failed search for the installment's posted payment", async () => {
  const installment: Installment = {
    installmentNumber: 1, amount: 25, scheduledDate: "2026-07-12",
    statementDate: null, dueDate: null, status: "unmatched",
    transactionKey: null, postedAmount: null, postedDate: null,
  };
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <InstallmentLinkDialog
        installment={installment}
        plan={{ installmentPlanKey: 3, accountKey: 4, accountName: "Card", currency: "EUR", installmentCount: 2 }}
        onOpenChange={vi.fn()}
      />
    </NextIntlClientProvider>,
  );

  expect(screen.getByRole("alert").textContent).toBe(messages.installments["link-load-failed"]);
  await userEvent.click(screen.getByRole("button", { name: messages.retry }));
  expect(state.refetch).toHaveBeenCalledOnce();
});
