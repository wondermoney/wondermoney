// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, test, vi } from "vitest";

import messages from "../../messages/en/common.json";
import { RecurringNoAccountsEmptyState } from "./RecurringNoAccountsEmptyState";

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

afterEach(cleanup);

test.each([
  ["writer", 1],
  ["viewer", 0],
  ["loading", 0],
] as const)("offers the first account to a reader who is: %s, %i times", (access, buttons) => {
  household.access = access;
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <RecurringNoAccountsEmptyState
        currencyCode="EUR"
        onAddAccount={vi.fn()}
        referenceTime={Date.UTC(2026, 11, 31)}
      />
    </NextIntlClientProvider>,
  );
  expect(
    screen.queryAllByRole("button", {
      name: messages.recurring.noAccountsAddAccount,
    }),
  ).toHaveLength(buttons);
});
