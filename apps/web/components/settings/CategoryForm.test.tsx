// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeAll, expect, test, vi } from "vitest";

import messages from "../../messages/en/common.json";
import CategoryForm from "./CategoryForm";

const { create } = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock("@/lib/api/category/useCreateCategory", () => ({
  default: () => ({ mutateAsync: create }),
}));

const root = {
  categoryKey: 3,
  name: "Transport",
  bgColor: "#335566",
  textColor: "#FFFFFF",
  isSystemCategory: false,
};
const child = { ...root, categoryKey: 4, name: "Ferries", parentCategoryKey: 3 };

beforeAll(() => {
  Element.prototype.scrollIntoView ??= () => {};
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

function renderForm() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <CategoryForm categories={[{ ...root, childCategory: [child], parentCategoryKey: null }, child]} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  create.mockReset();
});

test("the parent picker offers roots with children and excludes subcategories", async () => {
  const user = userEvent.setup();
  renderForm();
  screen.getByRole("combobox").focus();
  await user.keyboard("{ArrowDown}");
  expect(await screen.findByRole("option", { name: "Transport" })).toBeDefined();
  expect(screen.queryByRole("option", { name: "Ferries" })).toBeNull();
});

test("spaces alone do not reach the category API as a name", async () => {
  const user = userEvent.setup();
  renderForm();
  await user.type(screen.getByRole("textbox", { name: /Name/ }), "   ");
  await user.click(screen.getByRole("button", { name: "Create" }));
  expect(await screen.findByText("Category name is required")).toBeDefined();
  expect(create).not.toHaveBeenCalled();
});

test("a failed category save explains the failure and keeps the draft", async () => {
  create.mockRejectedValue(new Error("network unavailable"));
  const user = userEvent.setup();
  renderForm();
  const name = screen.getByRole("textbox", { name: /Name/ });
  await user.type(name, "Groceries");
  await user.click(screen.getByRole("button", { name: "Create" }));
  expect((await screen.findByRole("alert")).textContent).toContain("Failed to create category");
  expect((name as HTMLInputElement).value).toBe("Groceries");
});
