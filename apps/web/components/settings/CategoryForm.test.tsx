// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeAll, expect, test, vi } from "vitest";

import messages from "../../messages/en/common.json";
import CategoryForm from "./CategoryForm";

const { create, update } = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn() }));
vi.mock("@/lib/api/category/useEditCategory", () => ({
  default: () => ({ mutateAsync: update }),
}));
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
  update.mockReset();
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

const save = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole("button", { name: "Update" }));
const edit = (changes: object = {}) => {
  const onFormReset = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <CategoryForm
          categories={categories}
          editingCategory={{ ...root, icon: "bus", parentCategoryKey: null, ...changes }}
          onFormReset={onFormReset}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return onFormReset;
};
const categories = [{ ...root, parentCategoryKey: null }];

test("an edit sends only what was changed", async () => {
  const user = userEvent.setup();
  const onFormReset = edit();
  await user.type(screen.getByRole("textbox", { name: /Name/ }), " cost");
  await save(user);
  expect(update.mock.calls).toEqual([[{ categoryKey: 3, name: "Transport cost" }]]);
  expect(onFormReset).toHaveBeenCalledOnce();

  cleanup();
  edit({ countsAsSpending: false });
  await user.click(screen.getByRole("switch"));
  await save(user);
  expect(update).toHaveBeenLastCalledWith({ categoryKey: 3, countsAsSpending: true });
});

test("an edit without a change sends nothing and closes", async () => {
  const user = userEvent.setup();
  const onFormReset = edit();
  await save(user);
  expect(onFormReset).toHaveBeenCalledOnce();
  expect(update).not.toHaveBeenCalled();
});

test("a name put back after an unanswered save is sent", async () => {
  update.mockRejectedValueOnce(new Error("Network Error"));
  const user = userEvent.setup();
  edit();
  const name = screen.getByRole("textbox", { name: /Name/ });
  await user.type(name, "s");
  await save(user);
  await user.type(name, "{Backspace}");
  await save(user);
  expect(update.mock.calls.map(([request]) => request.name)).toEqual(["Transports", "Transport"]);
});
