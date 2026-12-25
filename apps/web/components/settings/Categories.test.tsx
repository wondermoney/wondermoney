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

test("the form to add a category opens from the page's button and closes again", async () => {
  query.data = { categories: [] };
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
