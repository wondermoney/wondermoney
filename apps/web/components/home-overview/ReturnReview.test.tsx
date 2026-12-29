// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { recordVisit, VISIT_KEY } from "@wondermoney/shared/return-visit";
import { NextIntlClientProvider } from "next-intl";
import { type ReactNode, StrictMode } from "react";
import { afterEach, beforeEach, test, vi } from "vitest";

import {
  ReturnVisitProvider,
  useReturnVisit,
} from "@/lib/home/ReturnVisitProvider";

import home from "../../messages/en/home.json";
import { ReturnReview } from "./ReturnReview";

const state = vi.hoisted(() => ({
  scope: "person-household",
  path: "/",
  params: new URLSearchParams(),
  viewer: false,
  count: 1,
  failed: false,
  alert: false,
  track: vi.fn(),
}));
vi.mock("@/lib/analytics/track", () => ({ track: state.track }));
vi.mock("next/navigation", () => ({ useSearchParams: () => state.params }));
vi.mock("@/i18n/navigation", () => ({
  usePathname: () => state.path,
  Link: ({
    children,
    onClick,
    href,
  }: {
    children: ReactNode;
    onClick: () => void;
    href: string;
  }) => (
    <a
      href={href}
      onClick={(event) => {
        event.preventDefault();
        onClick();
      }}
    >
      {children}
    </a>
  ),
}));
vi.mock("@/lib/api/user/useProfile", () => ({
  default: () => ({
    isSuccess: true,
    data: { demo: false, reviewScope: state.scope },
  }),
}));
vi.mock("@/lib/api/account/useTransactionReviewSummary", () => ({
  default: () => ({
    data: { count: state.count },
    isError: state.failed,
    isFetchedAfterMount: true,
  }),
}));
vi.mock("@/lib/api/banking/useBankingAlerts", () => ({
  default: () => ({
    isSuccess: true,
    data: { alerts: state.alert ? [{}] : [] },
  }),
}));
vi.mock("@/lib/api/banking/useLegacyBankMigration", () => ({
  useLegacyBankMigrationOverview: () => ({}),
}));
vi.mock("@/lib/api/transaction-import/useUnfinishedImport", () => ({
  useUnfinishedImport: () => ({}),
}));
vi.mock("@/lib/api/user/useEnableBankingCredential", () => ({
  default: () => ({}),
}));
vi.mock("@/components/activation/BankKeyWaitingCard", () => ({
  isBankKeyWaiting: () => false,
}));
vi.mock("@/lib/household/useIsHouseholdViewer", () => ({
  useIsHouseholdViewer: () => state.viewer,
}));

function Home() {
  const returning = useReturnVisit();
  return returning?.offeredAt ? (
    <ReturnReview visit={returning.visit} hidden={false} />
  ) : null;
}
function App() {
  return (
    <StrictMode>
      <NextIntlClientProvider locale="en" messages={home}>
        <ReturnVisitProvider>
          <Home />
        </ReturnVisitProvider>
      </NextIntlClientProvider>
    </StrictMode>
  );
}
const month = 30 * 86400000;
const now = Date.UTC(2026, 11, 29);
beforeEach(() => {
  vi.spyOn(Date, "now").mockReturnValue(now);
  Object.assign(state, {
    scope: "person-household",
    path: "/",
    params: new URLSearchParams(),
    viewer: false,
    count: 1,
    failed: false,
    alert: false,
  });
  state.track.mockReset();
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

test.each([
  "first visit",
  "too soon",
  "different account",
  "viewer",
  "empty inbox",
  "stale on failure",
  "bank alert",
  "deep link",
  "unknown scope",
])("no catch-up on %s", (scenario) => {
  if (scenario !== "first visit")
    recordVisit(
      localStorage,
      state.scope,
      now - month + (scenario === "too soon" ? 1 : 0),
    );
  if (scenario === "viewer") state.viewer = true;
  if (scenario === "empty inbox") state.count = 0;
  if (scenario === "stale on failure") state.failed = true;
  if (scenario === "bank alert") state.alert = true;
  if (scenario === "different account") state.scope = "other";
  if (scenario === "unknown scope") state.scope = "";
  if (scenario === "deep link") state.params.set("start", "import");
  render(<App />);
  assert.equal(screen.queryByRole("link"), null);
  assert.equal(state.track.mock.calls.length, 0);
});

test("at 30 days dismissal consumes the return, even after reopening Home", () => {
  recordVisit(localStorage, state.scope, now - month);
  const view = render(<App />);
  fireEvent.click(screen.getByRole("button", { name: "Not now" }));
  assert.equal(screen.queryByRole("link"), null);
  view.unmount();
  render(<App />);
  assert.equal(screen.queryByRole("link"), null);
  assert.deepEqual(
    state.track.mock.calls.map(([, event]) => event.action),
    ["shown", "dismissed"],
  );
});

test("the review link leads straight to the inbox and an account change drops the offer", () => {
  recordVisit(localStorage, state.scope, now - month);
  const view = render(<App />);
  const link = screen.getByRole("link", { name: "Review now" });
  assert.equal(link.getAttribute("href"), "/accounts/transactions/review");
  fireEvent.click(link);
  state.scope = "other";
  view.rerender(<App />);
  assert.equal(screen.queryByRole("link"), null);
  assert.deepEqual(
    state.track.mock.calls,
    ["shown", "clicked"].map((action) => [
      "in_app_nudge_interacted",
      { action, nudge: "return_review" },
    ]),
  );
});

test("a broken visit record is replaced without guessing an absence", () => {
  localStorage.setItem(VISIT_KEY, "{");
  render(<App />);
  assert.equal(screen.queryByRole("link"), null);
  assert.notEqual(localStorage.getItem(VISIT_KEY), "{");
});
