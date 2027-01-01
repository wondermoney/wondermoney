// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import enCategories from "../../messages/en/categories.json";
import enCommon from "../../messages/en/common.json";
import CategoriesTable from "./CategoriesTable";
import type { CategoryWithUI } from "./types";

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

vi.mock("next/navigation", () => ({
  usePathname: () => "/en/settings/categories",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

// The delete action calls the API through this hook; the tests only need to
// see which category it was asked to delete.
const deleteCategory = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/category/useDeleteCategory", () => ({
  default: () => ({ mutate: deleteCategory, isPending: false }),
}));

afterEach(() => {
  cleanup();
  deleteCategory.mockReset();
});

function category(
  categoryKey: number,
  name: string,
  subRows: CategoryWithUI[] = [],
): CategoryWithUI {
  return {
    categoryKey,
    name,
    bgColor: "#e2e8f0",
    textColor: "#0f172a",
    icon: "home",
    isSystemCategory: false,
    countsAsSpending: true,
    subRows,
  };
}

const categories = [
  category(1, "Household", [category(11, "Groceries"), category(12, "Rent")]),
  category(2, "Travel", [category(21, "Flights")]),
];

function renderTable({
  rows = categories,
  onEditCategory = () => {},
}: {
  rows?: CategoryWithUI[];
  onEditCategory?: (category: CategoryWithUI) => void;
} = {}) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider
        locale="en"
        messages={{ ...enCommon, ...enCategories }}
      >
        <CategoriesTable categories={rows} onEditCategory={onEditCategory} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

// Presses Tab until `target` has focus, failing if it never gets there.
async function tabTo(
  user: ReturnType<typeof userEvent.setup>,
  target: Element,
) {
  for (let i = 0; i < 50 && document.activeElement !== target; i++) {
    await user.tab();
  }
  assert.equal(document.activeElement, target, "not reachable with Tab");
}

const subcategories = ["Groceries", "Rent", "Flights"];

function visibleSubcategories() {
  return subcategories.filter((name) => screen.queryByText(name) !== null);
}

test("the header button collapses and expands every category group", async () => {
  const user = userEvent.setup();
  renderTable();

  // The table opens with every group expanded.
  assert.deepEqual(visibleSubcategories(), subcategories);

  await user.click(
    screen.getByRole("button", { name: enCommon["collapse-all-categories"] }),
  );
  assert.deepEqual(visibleSubcategories(), []);
  assert.ok(screen.getByText("Household"));
  assert.ok(screen.getByText("Travel"));

  await user.click(
    screen.getByRole("button", { name: enCommon["expand-all-categories"] }),
  );
  assert.deepEqual(visibleSubcategories(), subcategories);

  await user.click(
    screen.getByRole("button", { name: enCommon["collapse-all-categories"] }),
  );
  assert.deepEqual(visibleSubcategories(), []);
});

test("a category's chevron opens and closes only its own group", async () => {
  const user = userEvent.setup();
  renderTable();

  const collapseHousehold = screen.getByRole("button", {
    name: "Collapse Household",
  });
  assert.equal(collapseHousehold.getAttribute("aria-expanded"), "true");

  await user.click(collapseHousehold);
  assert.deepEqual(visibleSubcategories(), ["Flights"]);

  const expandHousehold = screen.getByRole("button", {
    name: "Expand Household",
  });
  assert.equal(expandHousehold.getAttribute("aria-expanded"), "false");
  // Travel keeps its own state.
  assert.ok(screen.getByRole("button", { name: "Collapse Travel" }));

  await user.click(screen.getByRole("button", { name: "Collapse Travel" }));
  assert.deepEqual(visibleSubcategories(), []);

  await user.click(expandHousehold);
  assert.deepEqual(visibleSubcategories(), ["Groceries", "Rent"]);
});

test("row and header chevrons point the same way", async () => {
  const user = userEvent.setup();
  renderTable();

  const chevron = (name: string) =>
    screen.getByRole("button", { name }).querySelector("svg");

  // Expanded: down, on the header and on a row.
  assert.ok(
    chevron(enCommon["collapse-all-categories"])?.classList.contains(
      "lucide-chevron-down",
    ),
  );
  assert.ok(
    chevron("Collapse Household")?.classList.contains("lucide-chevron-down"),
  );

  await user.click(
    screen.getByRole("button", { name: enCommon["collapse-all-categories"] }),
  );

  // Collapsed: right, on the header and on a row.
  assert.ok(
    chevron(enCommon["expand-all-categories"])?.classList.contains(
      "lucide-chevron-right",
    ),
  );
  assert.ok(
    chevron("Expand Household")?.classList.contains("lucide-chevron-right"),
  );
});

test("subcategory names are indented under their parent", () => {
  renderTable();

  const indent = (name: string) =>
    (screen.getByText(name).parentElement as HTMLElement).style.paddingLeft;

  assert.equal(indent("Groceries"), "1rem");
  assert.equal(indent("Household"), "");
});

test("edit and delete are buttons reached with Tab and pressed with Enter or Space", async () => {
  const user = userEvent.setup();
  const onEditCategory = vi.fn();
  renderTable({ onEditCategory });

  const edit = screen.getByRole("button", { name: "Edit Groceries" });
  await tabTo(user, edit);
  await user.keyboard("{Enter}");
  assert.equal(onEditCategory.mock.calls.length, 1);
  assert.equal(onEditCategory.mock.calls[0][0].categoryKey, 11);

  await user.keyboard(" ");
  assert.equal(onEditCategory.mock.calls.length, 2);

  const remove = screen.getByRole("button", { name: "Delete Groceries" });
  await user.tab();
  assert.equal(document.activeElement, remove);
  await user.keyboard(" ");
  assert.equal(deleteCategory.mock.calls.length, 1);
  assert.deepEqual(deleteCategory.mock.calls[0][0], { categoryKey: 11 });

  await user.keyboard("{Enter}");
  assert.equal(deleteCategory.mock.calls.length, 2);

  // The icons are decoration: the button's label names the action.
  assert.equal(edit.querySelector("svg")?.getAttribute("aria-hidden"), "true");
  assert.equal(
    remove.querySelector("svg")?.getAttribute("aria-hidden"),
    "true",
  );
});

test("a system category's edit and delete stay focusable but do nothing", async () => {
  const user = userEvent.setup();
  const onEditCategory = vi.fn();
  renderTable({
    rows: [{ ...category(3, "income"), isSystemCategory: true }],
    onEditCategory,
  });

  const edit = screen.getByRole("button", { name: "Edit Income" });
  const remove = screen.getByRole("button", { name: "Delete Income" });
  // aria-disabled rather than disabled, so the tooltip saying why can still
  // be reached by keyboard and pointer.
  assert.equal(edit.getAttribute("aria-disabled"), "true");
  assert.equal(remove.getAttribute("aria-disabled"), "true");

  await tabTo(user, edit);
  await user.keyboard("{Enter}");
  await user.keyboard(" ");
  await user.tab();
  assert.equal(document.activeElement, remove);
  await user.keyboard("{Enter}");
  await user.click(edit);
  await user.click(remove);

  assert.equal(onEditCategory.mock.calls.length, 0);
  assert.equal(deleteCategory.mock.calls.length, 0);
});

test.each(["viewer", "loading"] as const)("shows what counts as spending and changes nothing while the reader is: %s", (access) => {
  household.access = access;
  renderTable();
  assert.equal(screen.queryByRole("button", { name: /^(Edit|Delete) / }), null);
  const switches = screen.getAllByRole("switch") as HTMLButtonElement[];
  assert.ok(switches.length > 0);
  assert.ok(switches.every((toggle) => toggle.disabled));
  // The column goes for a viewer, and keeps its place for somebody who may turn out to be a writer.
  assert.equal(
    screen.queryByRole("columnheader", { name: enCommon.actions }) === null,
    access === "viewer",
  );
});
