// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, test, vi } from "vitest";

import messages from "../../messages/en/common.json";
import Categories from "./Categories";

const { query, refetch } = vi.hoisted(() => ({
  query: { data: undefined as unknown },
  refetch: vi.fn(),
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

vi.mock("@/lib/api/category/useCategories", () => ({
  default: () => ({
    data: query.data,
    isLoading: false,
    isError: query.data === undefined,
    refetch,
  }),
}));

afterEach(() => {
  cleanup();
  query.data = undefined;
});

test("offers to retry instead of spinning indefinitely when categories fail to load", async () => {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <Categories />
    </NextIntlClientProvider>,
  );

  expect(screen.getByRole("alert").textContent).toContain("Error loading data");
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(refetch).toHaveBeenCalledOnce();
});

const stubBrowser = () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  }));
};

test("the form to add a category opens from the page's button and closes again", async () => {
  query.data = { categories: [] };
  stubBrowser();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <Categories />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );

  expect(screen.queryByRole("dialog")).toBeNull();
  await userEvent.click(
    screen.getByRole("button", { name: messages["add-category"] }),
  );
  expect(
    screen.getByRole("dialog", { name: messages["add-category"] }),
  ).toBeTruthy();

  await userEvent.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).toBeNull();
  vi.unstubAllGlobals();
});

test("what was typed stays when the categories are fetched again", async () => {
  const transport = {
    name: "Transport", categoryKey: 3, bgColor: "#335566", textColor: "#FFFFFF",
    isSystemCategory: false, subRows: [], parentCategoryKey: null,
  };
  query.data = { categories: [transport] };
  stubBrowser();
  const client = new QueryClient();
  const page = () => (
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <Categories />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  const { rerender } = render(page());
  await userEvent.click(screen.getByRole("button", { name: "Edit Transport" }));
  const name = screen.getByRole<HTMLInputElement>("textbox", { name: /Name/ });
  await userEvent.type(name, " cost");

  query.data = { categories: [{ ...transport, name: "Travel" }] };
  rerender(page());
  expect(name.value).toBe("Transport cost");
  vi.unstubAllGlobals();
});

test.each(["viewer", "loading"] as const)("offers no category to add while the reader is: %s", (access) => {
  household.access = access;
  query.data = { categories: [] };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <Categories />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  expect(
    screen.queryByRole("button", { name: messages["add-category"] }),
  ).toBeNull();
});
