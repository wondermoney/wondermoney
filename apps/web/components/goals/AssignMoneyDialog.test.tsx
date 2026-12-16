// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

import messages from "../../messages/en/common.json";
import AssignMoneyDialog from "./AssignMoneyDialog";

const state = vi.hoisted(() => ({ refetch: vi.fn(), save: vi.fn() }));
vi.mock("@/lib/api/goals/useAvailableToAssign", () => ({
  default: () => ({ error: new Error("Offline"), isError: true, refetch: state.refetch }),
}));
vi.mock("@/lib/api/goals/useAssignGoalMoney", () => ({
  default: () => ({ mutateAsync: state.save }),
}));
vi.mock("@/components/ui/dialog-responsive", () => ({
  DrawerDialog: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

afterEach(cleanup);

it("shows a retry and prevents assigning money when the available amount failed to load", () => {
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <AssignMoneyDialog goalKey={2} isOpen onOpenChange={vi.fn()} currencyCode="EUR" />
    </NextIntlClientProvider>,
  );
  expect(screen.getByRole<HTMLButtonElement>("button", { name: messages.submit }).disabled).toBe(true);
  expect(screen.queryByText(/Available to assign:.*0\.00/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: messages["try-again"] }));
  expect(state.refetch).toHaveBeenCalledOnce();
  expect(state.save).not.toHaveBeenCalled();
});
