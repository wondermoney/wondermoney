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
vi.mock("@/lib/api/account/useAccounts", () => ({ default: () => ({}) }));
vi.mock("@/lib/api/tag/useTags", () => ({ default: () => ({}) }));
vi.mock("@/lib/api/configs/useConfigs", () => ({ default: () => ({}) }));

test("a rule on a built-in main category names it, though the editor does not offer it", () => {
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
    ["Health", "Food"],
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
