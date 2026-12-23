// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, test, vi } from "vitest";

import messages from "../../messages/en/common.json";
import BudgetDeleteModal from "./BudgetDeleteModal";

const mocks = vi.hoisted(() => ({ remove: vi.fn(), refresh: vi.fn() }));
vi.mock("@/lib/api/budget/useDeleteBudget", () => ({
  default: () => ({ mutateAsync: mocks.remove }),
}));
vi.mock("@/i18n/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("@/lib/utils/queryInvalidation", () => ({ invalidateBudgets: vi.fn().mockResolvedValue(undefined) }));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function open() {
  const closeModal = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <BudgetDeleteModal isOpen budgetKey={3} budgetName="Household" closeModal={closeModal} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return closeModal;
}

test("shows a failed budget deletion and keeps the confirmation open", async () => {
  mocks.remove.mockRejectedValue(new Error("network unavailable"));
  const closeModal = open();
  await userEvent.click(screen.getByRole("button", { name: messages.delete }));
  expect((await screen.findByRole("alert")).textContent).toBe(messages["server-error"]);
  expect(closeModal).not.toHaveBeenCalled();
});

test("blocks another delete or dismissal while deletion is in flight", async () => {
  let finish = () => {};
  mocks.remove.mockReturnValue(new Promise<void>((resolve) => { finish = resolve; }));
  const closeModal = open();
  const user = userEvent.setup();
  const remove = screen.getByRole<HTMLButtonElement>("button", { name: messages.delete });
  await user.click(remove);
  expect(remove.disabled).toBe(true);
  await user.click(remove);
  await user.keyboard("{Escape}");
  expect(mocks.remove).toHaveBeenCalledOnce();
  expect(closeModal).not.toHaveBeenCalled();
  await act(async () => finish());
  expect(closeModal).toHaveBeenCalledOnce();
});
