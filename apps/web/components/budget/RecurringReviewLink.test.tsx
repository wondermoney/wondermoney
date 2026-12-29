// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import messages from "../../messages/en/common.json";
import { RecurringReviewLink } from "./RecurringReviewLink";

const candidate = {
  status: "candidate",
  source: "detected",
  type: "bill",
  recurringSeriesKey: 3,
  accountKey: { accountKey: 2 },
  confidenceScore: 89,
};
const state = () => ({
  owner: 1,
  role: "member",
  hidden: false,
  demo: false,
  accounts: [{ accountKey: 2, myAccess: "write", closed: false }],
  items: [candidate],
  error: false,
  fresh: true,
});
let data = state();
const track = vi.hoisted(() => vi.fn());
vi.mock("@/lib/analytics/track", () => ({ track }));
vi.mock("@/lib/privacy/usePrivacyMode", () => ({
  usePrivacyMode: () => ({ hidden: data.hidden }),
}));
vi.mock("@/lib/api/user/useProfile", () => ({
  default: () => ({ data: { demo: data.demo } }),
}));
vi.mock("@/lib/api/household/useHousehold", () => ({
  default: () => ({
    data: {
      viewerAppuserKey: 4,
      members: [
        { appuserKey: data.owner, role: "owner" },
        { appuserKey: 4, role: data.role },
      ],
    },
  }),
}));
vi.mock("@/lib/api/account/useAccounts", () => ({
  default: () => ({ data: { accounts: data.accounts } }),
}));
vi.mock("@/lib/api/recurring/useRecurringItems", () => ({
  default: () => ({
    data: { items: data.items },
    isError: data.error,
    isFetchedAfterMount: data.fresh,
  }),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, onClick }: React.ComponentProps<"a">) => (
    <a
      href={href}
      onClick={(event) => {
        event.preventDefault();
        onClick?.(event);
      }}
    >
      {children}
    </a>
  ),
}));

afterEach(() => {
  cleanup();
  localStorage.clear();
  track.mockClear();
  data = state();
});

const offer = () => (
  <NextIntlClientProvider locale="en" messages={messages}>
    <RecurringReviewLink />
  </NextIntlClientProvider>
);
const link = () =>
  screen.queryByRole("link", { name: "Review detected recurring payments" });

test("one link opens the queue, dismissal follows the viewer and household", () => {
  data.items.push({ ...candidate, recurringSeriesKey: 9 });
  const view = render(offer());
  view.rerender(offer());
  assert.equal(
    link()?.getAttribute("href"),
    "/accounts/recurring?review=budget#recurring-review",
  );
  fireEvent.click(link()!);
  fireEvent.click(screen.getByRole("button", { name: "Hide for now" }));
  assert.equal(link(), null);
  assert.deepEqual(
    track.mock.calls,
    ["shown", "clicked", "dismissed"].map((action) => [
      "in_app_nudge_interacted",
      { nudge: "recurring_review", action },
    ]),
  );
  data.owner = 6;
  data.fresh = false;
  view.rerender(offer());
  assert.equal(link(), null);
  data.fresh = true;
  view.rerender(offer());
  assert.ok(link());
  data.owner = 1;
  view.rerender(offer());
  assert.equal(link(), null);
});

test("only new actionable expenses invite review and clearing the queue removes the link", () => {
  const view = render(<></>);
  for (const change of [
    { items: [] },
    { items: [{ ...candidate, status: "dismissed" }] },
    { items: [{ ...candidate, status: "confirmed" }] },
    { items: [{ ...candidate, confidenceScore: 90 }] },
    { items: [{ ...candidate, source: "user_created" }] },
    { items: [{ ...candidate, type: "income" }] },
    { accounts: [] },
    { accounts: [{ accountKey: 2, myAccess: "read", closed: false }] },
    { accounts: [{ accountKey: 2, myAccess: "owner", closed: true }] },
    { role: "viewer" },
    { role: "unknown" },
    { hidden: true },
    { demo: true },
    { error: true },
    { fresh: false },
  ]) {
    data = { ...state(), ...change };
    view.rerender(offer());
    assert.equal(link(), null);
  }
  assert.equal(track.mock.calls.length, 0);
  data = state();
  view.rerender(offer());
  assert.ok(link());
  data.items = [];
  view.rerender(offer());
  assert.equal(link(), null);
});
