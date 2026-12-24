// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { useState } from "react";
import { afterEach, expect, test, vi } from "vitest";

import common from "../../messages/en/common.json";
import expenseGroups from "../../messages/en/expense-groups.json";
import { CreateExpenseGroupDialog } from "./CreateExpenseGroupDialog";

vi.mock("@/i18n/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/utils/useMediaQuery", () => ({ useMediaQuery: () => true }));
vi.mock("@/lib/api/account/useCurrencies", () => ({ default: () => ({}) }));
vi.mock("@/lib/api/net-worth/useNetWorth", () => ({ default: () => ({}) }));
vi.mock("@/lib/api/household/useHousehold", () => ({ default: () => ({}) }));
vi.mock("@/lib/api/expense-group/useExpenseGroups", () => ({
  useCreateExpenseGroup: () => ({ isPending: false }),
}));

afterEach(cleanup);

function Groups() {
  const [open, setOpen] = useState(true);
  return (
    <NextIntlClientProvider locale="en" messages={{ ...common, ...expenseGroups }} timeZone="UTC">
      <button type="button" onClick={() => setOpen(true)}>New group</button>
      <CreateExpenseGroupDialog open={open} onOpenChange={setOpen} />
    </NextIntlClientProvider>
  );
}

test("Cancel discards the name and people before the dialog reopens", async () => {
  const user = userEvent.setup();
  render(<Groups />);
  await user.type(screen.getByPlaceholderText("Lisbon trip"), "Discarded trip");
  await user.type(screen.getByPlaceholderText("Email (optional)"), "guest@example.test");
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await user.click(screen.getByRole("button", { name: "New group" }));
  expect(screen.getByPlaceholderText<HTMLInputElement>("Lisbon trip").value).toBe("");
  expect(screen.getByPlaceholderText<HTMLInputElement>("Email (optional)").value).toBe("");
});
