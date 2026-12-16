// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, test, vi } from "vitest";

import messages from "../../messages/en/common.json";
import Categories from "./Categories";

const { refetch } = vi.hoisted(() => ({ refetch: vi.fn() }));
vi.mock("@/lib/api/category/useCategories", () => ({
  default: () => ({ data: undefined, isLoading: false, isError: true, refetch }),
}));

afterEach(cleanup);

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
