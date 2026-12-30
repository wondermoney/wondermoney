// @vitest-environment jsdom
import assert from "node:assert/strict";

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { recordVisit, VISIT_KEY } from "@wondermoney/shared/return-visit";
import { NextIntlClientProvider } from "next-intl";
import { type ReactNode, StrictMode } from "react";
import { afterEach, beforeEach, test, vi } from "vitest";

import { markPasskeyOfferPending } from "@/lib/auth/passkey-offer";
import {
  ReturnVisitProvider,
  useReturnVisit,
} from "@/lib/home/ReturnVisitProvider";
import { WithPrivacyMode } from "@/lib/privacy/privacy-test-utils";

import home from "../../messages/en/home.json";
import { ReturnReview } from "./ReturnReview";
import { WeeklyReview } from "./WeeklyReview";

const state = vi.hoisted(() => ({
  scope: "person-household",
  path: "/",
  params: new URLSearchParams(),
  viewer: false,
  count: 1,
  failed: false,
  alert: false,
  track: vi.fn(),
  blocker: "",
  portfolio: false,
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
    onClick: (event: React.MouseEvent) => void;
    href: string;
  }) => (
    <a
      href={href}
      onClick={(event) => {
        event.preventDefault();
        onClick(event);
      }}
    >
      {children}
    </a>
  ),
}));
vi.mock("@/lib/api/user/useProfile", () => ({
  default: () => ({
    isSuccess: true,
    isFetchedAfterMount: true,
    data: { demo: false, reviewScope: state.scope, bankSyncCredentials: state.blocker === "shared" ? "instance" : "user" },
  }),
}));
vi.mock("@/lib/api/account/useTransactionReviewSummary", () => ({
  default: () => ({
    data: { count: state.count, totalAbs: 999, currency: "EUR" },
    isError: state.failed,
    isSuccess: !state.failed,
    isFetchedAfterMount: state.blocker !== "cached",
  }),
}));
vi.mock("@/lib/api/banking/useBankingAlerts", () => ({
  default: () => ({
    isSuccess: true,
    data: { alerts: state.alert ? [{}] : [] },
  }),
}));
vi.mock("@/lib/api/banking/useLegacyBankMigration", () => ({
  useLegacyBankMigrationOverview: () => ({ isSuccess: true }),
}));
vi.mock("@/lib/api/transaction-import/useUnfinishedImport", () => ({
  useUnfinishedImport: () => ({
    isSuccess: state.blocker !== "loading import",
    data: state.blocker === "import" ? {} : null,
  }),
}));
vi.mock("@/lib/api/user/useEnableBankingCredential", () => ({
  default: () => ({ isSuccess: true, data: { pending: state.blocker === "key" || state.blocker === "shared" } }),
}));
vi.mock("@/components/activation/BankKeyWaitingCard", () => ({
  isBankKeyWaiting: (credential: { pending: boolean }) => credential.pending,
}));

vi.mock("@/lib/api/instance/useInstance", () => ({
  useInstanceKnown: () => state.blocker !== "instance",
  useConfirmedFeature: (select: (features: object) => boolean) =>
    select({ fileStorage: true, bankSync: true, passkey: true }),
}));
vi.mock("@/lib/api/household/useHousehold", () => ({
  default: () => ({
    isSuccess: true,
    data: { viewerAppuserKey: 1, members: [{ appuserKey: 1, role: state.viewer ? "viewer" : state.blocker === "role" ? null : "owner" }] },
  }),
}));
vi.mock("@/lib/api/account/useAccounts", () => ({
  default: () => ({ isSuccess: true, data: { accounts: [{ myAccess: state.blocker === "read" ? "read" : "write" }] } }),
}));
vi.mock("@/lib/api/banking/useExistingAccountOffers", () => ({
  useExistingAccountOffers: () => ({ isSuccess: true, data: { offers: state.blocker === "offer" ? [{}] : [] } }),
}));
vi.mock("@/lib/api/banking/useReconnectCardQuestions", () => ({
  useReconnectCardQuestions: () => ({ isSuccess: true, data: { questions: [] } }),
}));
vi.mock("@/lib/api/insights/useInsights", () => ({
  default: () => ({ data: { insights: state.blocker === "insight" ? [{}] : [] } }),
}));
vi.mock("@/lib/api/user/useCompleteVersionedOnboarding", () => ({
  useOnboardingBootstrap: () => ({ isSuccess: true, data: { onboarding: { completed: state.blocker !== "onboarding" } } }),
}));
vi.mock("@/lib/api/user/useMobileCompanion", () => ({
  useMobileCompanionQuery: () => ({ data: state.blocker === "companion" }),
}));
vi.mock("./useHomeTransactions", () => ({
  LATEST_SHOWN: 6,
  useHomeLatestTransactions: () => ({ latest: { data: { transactions: [{ transactionKey: 1 }] } } }),
}));

function Home({ weekly }: { weekly?: boolean }) {
  const returning = useReturnVisit();
  if (weekly && returning?.weekly) return (
    <WeeklyReview
      visit={returning.visit}
      weekly={returning.weekly}
      setupPending={state.blocker === "setup"}
      customizing={false}
      preferencesBusy={false}
      stores
      insightsVisible
      portfolioVisible={state.portfolio}
    />
  );
  return returning?.offeredAt ? (
    <ReturnReview visit={returning.visit} hidden={false} />
  ) : null;
}
function App({ weekly = false, messages = home, locale = "en" }: { weekly?: boolean; messages?: typeof home; locale?: string }) {
  return (
    <StrictMode>
      <NextIntlClientProvider locale={locale} messages={messages}>
        <ReturnVisitProvider>
          <WithPrivacyMode hidden><Home weekly={weekly} /></WithPrivacyMode>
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
    blocker: "",
    portfolio: false,
  });
  state.track.mockReset();
});
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  localStorage.clear();
  Reflect.deleteProperty(navigator, "locks");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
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

test.each(["role", "read", "onboarding", "offer", "passkey", "instance", "loading import", "import", "key"])(
  "a return waits for recovery and confirmed access (%s)", (blocker) => {
    recordVisit(localStorage, state.scope, now - month);
    state.blocker = blocker;
    if (blocker === "passkey") markPasskeyOfferPending();
    render(<App />);
    assert.equal(screen.queryAllByRole("link").length, 0);
    assert.equal(state.track.mock.calls.length, 0);
  },
);

test("a late import check releases the return only when there is no recovery", () => {
  recordVisit(localStorage, state.scope, now - month);
  state.blocker = "loading import";
  const view = render(<App />);
  assert.equal(state.track.mock.calls.length, 0);
  state.blocker = "";
  view.rerender(<App />);
  assert.ok(screen.getByRole("link", { name: "Review now" }));
  state.blocker = "read";
  view.rerender(<App />);
  assert.equal(screen.queryAllByRole("link").length, 0);
});

function recentVisit() {
  recordVisit(localStorage, state.scope, now - 86400000);
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: { request: async (_name: string, run: () => void) => run() },
  });
}

test.each(["en", "pt", "es", "fr", "it", "de"])("weekly check-in links to the inbox with amounts hidden in %s", async locale => {
  recentVisit();
  const messages = (await import(`../../messages/${locale}/home.json`)).default;
  const copy = messages.homeOverview.latest;
  const view = render(<App weekly messages={messages} locale={locale} />);
  assert.ok(screen.getByText(copy.weekly));
  assert.doesNotMatch(view.container.textContent ?? "", /999/);
  const link = screen.getByRole("link", { name: copy["review-now"] });
  assert.equal(link.getAttribute("href"), "/accounts/transactions/review");
  fireEvent.click(link);
  assert.equal(screen.queryByRole("link"), null);
  assert.deepEqual(state.track.mock.calls, ["shown", "clicked"].map((action) => [
    "in_app_nudge_interacted", { action, nudge: "weekly_review" },
  ]));
});

test.each(["cached", "failed", "empty", "onboarding", "setup", "role", "read", "offer", "import", "alert", "instance", "companion", "insight", "directed"])(
  "leaves the weekly slot unused on %s", blocker => {
    recentVisit();
    state.blocker = blocker;
    if (blocker === "empty") state.count = 0;
    if (blocker === "alert") state.alert = true;
    if (blocker === "failed") state.failed = true;
    if (blocker === "directed") state.params.set("start", "import");
    render(<App weekly />);
    assert.equal(screen.queryByRole("link"), null);
    assert.equal(localStorage.length, 1);
  },
);

test("dismissal and loss of access both end a weekly offer across foreground changes", () => {
  for (const reason of ["dismiss", "viewer"]) {
    localStorage.clear();
    state.viewer = false;
    recentVisit();
    const view = render(<App weekly />);
    const dismiss = screen.getByRole("button", { name: "Not now" });
    if (reason === "dismiss") fireEvent.click(dismiss);
    else state.viewer = true;
    view.rerender(<App weekly />);
    assert.equal(screen.queryByRole("link"), null);
    state.viewer = false;
    for (const hidden of [true, false]) {
      vi.spyOn(document, "hidden", "get").mockReturnValue(hidden);
      act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    }
    assert.equal(screen.queryByRole("link"), null);
    view.unmount();
  }
  assert.deepEqual(state.track.mock.calls, ["shown", "dismissed"].map((action) => [
    "in_app_nudge_interacted", { action, nudge: "weekly_review" },
  ]));
});

test("a personal key is no blocker when the server key covers this household", () => {
  recentVisit();
  state.blocker = "shared";
  render(<App weekly />);
  assert.ok(screen.getByRole("link", { name: "Review now" }));
});

test("a visible portfolio suggestion leaves the weekly slot for the next eligible arrival", () => {
  recentVisit();
  state.portfolio = true;
  const first = render(<App weekly />);
  assert.equal(screen.queryByRole("link"), null);
  first.unmount();
  localStorage.setItem("wm:net-worth-portfolio-link-suggestion:dismissedUntil", String(now + 1000));
  render(<App weekly />);
  assert.ok(screen.getByRole("link", { name: "Review now" }));
});

test("weekly review skips browsers without a reliable cross-tab claim", () => {
  recentVisit();
  Reflect.deleteProperty(navigator, "locks");
  render(<App weekly />);
  assert.equal(screen.queryByRole("link"), null);
  assert.equal(localStorage.length, 1);
});

test("weekly claims wait for the viewport and drop stale callbacks after losing access", () => {
  recentVisit();
  let observe!: (visible: boolean) => void;
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: (entries: object[]) => void) {
      observe = (visible) => callback([{ isIntersecting: visible, intersectionRatio: visible ? 1 : 0 }]);
    }
    observe() {}
    disconnect() {}
  });
  const view = render(<App weekly />);
  observe(false);
  assert.equal(state.track.mock.calls.length, 0);
  observe(true);
  observe(true);
  state.viewer = true;
  view.rerender(<App weekly />);
  observe(true);
  assert.deepEqual(state.track.mock.calls, [
    ["in_app_nudge_interacted", { action: "shown", nudge: "weekly_review" }],
  ]);
});
