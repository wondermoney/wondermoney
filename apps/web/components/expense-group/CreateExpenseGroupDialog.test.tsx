// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { useState } from "react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";

import common from "../../messages/en/common.json";
import expenseGroups from "../../messages/en/expense-groups.json";
import { CreateExpenseGroupDialog } from "./CreateExpenseGroupDialog";

const create = vi.hoisted(() => vi.fn());
vi.mock("@/i18n/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/utils/useMediaQuery", () => ({ useMediaQuery: () => true }));
vi.mock("@/lib/api/account/useCurrencies", () => ({
  default: () => ({
    data: {
      currencies: [
        { currencyKey: 1, code: "USD", description: "US Dollar" },
        { currencyKey: 2, code: "EUR", description: "Euro" },
      ],
    },
  }),
}));
vi.mock("@/lib/api/net-worth/useNetWorth", () => ({ default: () => ({}) }));
vi.mock("@/lib/api/household/useHousehold", () => ({ default: () => ({}) }));
vi.mock("@/lib/api/expense-group/useExpenseGroups", () => ({
  useCreateExpenseGroup: () => ({ isPending: false, mutateAsync: create }),
}));

afterEach(cleanup);

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.scrollIntoView ??= () => {};
});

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

test("offers the currencies by name, and creates the group in the one picked", async () => {
  const user = userEvent.setup();
  create.mockResolvedValue({ expenseGroupKey: 1 });
  render(<Groups />);
  await user.type(screen.getByPlaceholderText("Lisbon trip"), "Trip");
  const currency = screen.getByRole("combobox", { name: "Currency" });
  expect(currency.textContent).toBe("EUR");
  await user.click(currency);
  expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["EUR (Euro)", "USD (US Dollar)"]);
  await user.click(screen.getByRole("option", { name: "USD (US Dollar)" }));
  expect(currency.textContent).toBe("USD");
  await user.click(screen.getByRole("button", { name: "Create group" }));
  expect(create.mock.calls[0]?.[0]).toMatchObject({ name: "Trip", currencyCode: "USD" });
});

test("a click outside the currency list closes the list and keeps the form", async () => {
  const user = userEvent.setup();
  render(<Groups />);
  await user.type(screen.getByPlaceholderText("Lisbon trip"), "Kept trip");
  await user.click(screen.getByRole("combobox", { name: "Currency" }));
  // Radix starts listening for outside clicks a tick after the list opens.
  await new Promise((resolve) => setTimeout(resolve, 0));
  fireEvent.pointerDown(document.body);
  fireEvent.click(document.body);
  await waitFor(() => expect(screen.queryAllByRole("option")).toHaveLength(0));
  expect(screen.getByPlaceholderText<HTMLInputElement>("Lisbon trip").value).toBe("Kept trip");
});
