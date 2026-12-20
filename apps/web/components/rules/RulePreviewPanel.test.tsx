// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, it, vi } from "vitest";

import type { RuleDraft } from "@/lib/api/rule/useRules";

import messages from "../../messages/en/rules.json";
import { RulePreviewPanel } from "./RulePreviewPanel";

vi.mock("@/lib/api/rule/useRules", () => ({
  useRulePreview: () => ({
    data: { matchCount: 6, changeCount: 4, transactions: [] },
    isError: false,
    isFetching: false,
  }),
}));

afterEach(cleanup);

it("hides the previous rule's match count as soon as a condition changes", () => {
  const preview = (value: string) => {
    const draft: RuleDraft = {
      match: "all",
      conditions: [{ field: "merchant", operator: "equals", value }],
      actions: [{ type: "mark_reviewed" }],
    };
    return (
      <NextIntlClientProvider locale="en" messages={messages}>
        <RulePreviewPanel
          draft={draft}
          lookups={{
            account: () => undefined,
            amount: String,
            category: () => undefined,
            tag: () => undefined,
            transactionType: String,
          }}
        />
      </NextIntlClientProvider>
    );
  };
  const view = render(preview("Corner shop"));
  expect(screen.getByText("6 transactions match")).toBeTruthy();

  view.rerender(preview("Cafe"));
  expect(screen.queryByText("6 transactions match")).toBe(null);
  expect(screen.getByText(messages.rules.preview.loading)).toBeTruthy();
});
