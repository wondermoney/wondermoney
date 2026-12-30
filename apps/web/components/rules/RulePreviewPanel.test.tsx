// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, it, vi } from "vitest";

import type { RuleDraft, RulePreview } from "@/lib/api/rule/useRules";

import messages from "../../messages/en/rules.json";
import { RulePreviewPanel, useDraftPreview } from "./RulePreviewPanel";

const preview = vi.hoisted(() => ({
  data: { matchCount: 6, changeCount: 4, transactions: [] } as RulePreview,
}));

vi.mock("@/lib/api/rule/useRules", () => ({
  useRulePreview: () => ({
    data: preview.data,
    error: null,
    isFetching: false,
  }),
}));

afterEach(cleanup);

const lookups = {
  account: () => undefined,
  amount: String,
  category: () => undefined,
  tag: () => undefined,
  transactionType: String,
};

function Panel({ draft }: { draft: RuleDraft }) {
  return <RulePreviewPanel preview={useDraftPreview(draft)} lookups={lookups} />;
}

it("hides the previous rule's match count as soon as a condition changes", () => {
  const panel = (value: string) => {
    const draft: RuleDraft = {
      match: "all",
      conditions: [{ field: "merchant", operator: "equals", value }],
      actions: [{ type: "mark_reviewed" }],
    };
    return (
      <NextIntlClientProvider locale="en" messages={messages}>
        <Panel draft={draft} />
      </NextIntlClientProvider>
    );
  };
  const view = render(panel("Corner shop"));
  expect(screen.getByText("6 transactions match")).toBeTruthy();

  view.rerender(panel("Cafe"));
  expect(screen.queryByText("6 transactions match")).toBe(null);
  expect(screen.getByText(messages.rules.preview.loading)).toBeTruthy();
});

it("says a merchant is set when the preview comes without its name", () => {
  const row = {
    accountName: null,
    amount: -5,
    categoryKey: null,
    currency: "EUR",
    description: "Groceries",
    hidden: false,
    merchantName: null,
    transactionDate: null,
  };
  preview.data = {
    matchCount: 2,
    changeCount: 2,
    transactions: [
      { ...row, transactionKey: 1, changes: { merchant: { merchantKey: 9, name: "" } } },
      { ...row, transactionKey: 2, changes: { merchant: { merchantKey: 8, name: "Bakery" } } },
    ],
  };
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <Panel
        draft={{
          match: "all",
          conditions: [{ field: "merchant", operator: "equals", value: "x" }],
          actions: [{ type: "set_merchant", merchantId: 9 }],
        }}
      />
    </NextIntlClientProvider>,
  );

  expect(screen.getByText(messages.rules.actions.set_merchant)).toBeTruthy();
  expect(screen.getByText("Merchant: Bakery")).toBeTruthy();
});
