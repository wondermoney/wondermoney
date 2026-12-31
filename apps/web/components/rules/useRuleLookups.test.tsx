// @vitest-environment jsdom
import assert from "node:assert/strict";

import { renderHook } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { test, vi } from "vitest";

import enCategories from "../../messages/en/categories.json";
import enCommon from "../../messages/en/common.json";
import ptCategories from "../../messages/pt/categories.json";
import ptCommon from "../../messages/pt/common.json";
import { useRuleLookups } from "./useRuleLookups";

vi.mock("@/lib/api/category/useCategories", () => ({
  default: () => ({
    data: {
      categories: [
        {
          categoryKey: 1,
          name: "WELLNESS",
          isSystemCategory: true,
          childCategory: [
            { categoryKey: 2, name: "HEALTH", isSystemCategory: true },
          ],
        },
        { categoryKey: 3, name: "Food", isSystemCategory: false },
      ],
    },
  }),
}));
vi.mock("@/lib/api/account/useAccounts", () => ({
  default: () => ({
    data: {
      accounts: [
        { accountKey: 1, accountName: "Checking", myAccess: "write" },
        { accountKey: 2, accountName: "Shared to view", myAccess: "read" },
      ],
    },
  }),
}));
vi.mock("@/lib/api/tag/useTags", () => ({ default: () => ({}) }));
vi.mock("@/lib/api/configs/useConfigs", () => ({
  default: () => ({
    data: {
      currencies: [
        {
          currencyKey: 1,
          code: "CHF",
          description: "Franco suíço",
          englishName: "Swiss Franc",
        },
      ],
    },
  }),
}));

test("the rule editor offers and names built-in main categories", () => {
  const { result } = renderHook(() => useRuleLookups(), {
    wrapper: ({ children }) => (
      <NextIntlClientProvider
        locale="en"
        messages={{ ...enCommon, ...enCategories }}
      >
        {children}
      </NextIntlClientProvider>
    ),
  });

  assert.equal(result.current.lookups.category(1), "Wellness");
  assert.deepEqual(
    result.current.options.categories.map((option) => option.label),
    ["Wellness", "Health", "Food"],
  );
});

test("a person's own category keeps its name when a built-in one is called the same", () => {
  const { result } = renderHook(() => useRuleLookups(), {
    wrapper: ({ children }) => (
      <NextIntlClientProvider
        locale="pt"
        messages={{ ...ptCommon, ...ptCategories }}
      >
        {children}
      </NextIntlClientProvider>
    ),
  });

  assert.equal(result.current.lookups.category(3), "Food");
});

test("an account the member can only view is named, and marked for the editor", () => {
  const { result } = renderHook(() => useRuleLookups(), {
    wrapper: ({ children }) => (
      <NextIntlClientProvider
        locale="en"
        messages={{ ...enCommon, ...enCategories }}
      >
        {children}
      </NextIntlClientProvider>
    ),
  });

  assert.equal(result.current.lookups.account(2), "Shared to view");
  assert.deepEqual(result.current.options.accounts, [
    { value: "1", label: "Checking", readOnly: false },
    { value: "2", label: "Shared to view", readOnly: true },
  ]);
});

test("a currency is found by the names the other pickers search", () => {
  const { result } = renderHook(() => useRuleLookups(), {
    wrapper: ({ children }) => (
      <NextIntlClientProvider
        locale="pt"
        messages={{ ...ptCommon, ...ptCategories }}
      >
        {children}
      </NextIntlClientProvider>
    ),
  });

  assert.deepEqual(result.current.options.currencies, [
    {
      value: "CHF",
      label: "CHF (Franco suíço)",
      keywords: ["CHF", "Franco suíço", "Swiss Franc", "Franco suico"],
    },
  ]);
});
