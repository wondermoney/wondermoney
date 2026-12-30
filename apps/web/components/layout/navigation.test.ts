import assert from "node:assert/strict";

import { test } from "vitest";

import { activeTab, NAVIGATION } from "./navigation";

test("More exposes all enabled Accounts destinations", () => {
  assert.deepEqual(
    NAVIGATION.find((item) => item.id === "accounts")?.children,
    [
      {
        id: "accounts.overview",
        href: "/accounts",
        labelKey: "navigation.overview",
      },
      {
        id: "accounts.transactions",
        href: "/accounts/transactions",
        labelKey: "navigation.transactions",
      },
      {
        id: "accounts.recurring",
        href: "/accounts/recurring",
        labelKey: "navigation.bills-subscriptions",
      },
    ],
  );
});

test("detail routes keep their parent tab selected, and only on a full path segment", () => {
  for (const [path, id] of [
    ["/", "home"],
    ["/accounts/123/transactions", "accounts"],
    ["/accounts/recurring", "accounts"],
    ["/budgets/42/2026/11", "budgets"],
    ["/portfolio/42/holdings", "portfolio"],
    ["/loans/123", "more"],
    ["/accounts-other", "more"],
    ["/settings", "more"],
    ["/more", "more"],
  ]) {
    assert.equal(activeTab(path).id, id, path);
  }
});
