// @vitest-environment jsdom
import assert from "node:assert/strict";

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, test, vi } from "vitest";

import ReportsPage from "@/app/[locale]/(full-layout)/reports/page";
import type { ReportFilters } from "@/lib/api/reports/types";
import { writePrivacyMode } from "@/lib/privacy/privacy-mode-store";

import common from "../../messages/en/common.json";
import en from "../../messages/en/reports.json";
import es from "../../messages/es/reports.json";
import fr from "../../messages/fr/reports.json";
import it from "../../messages/it/reports.json";
import pt from "../../messages/pt/reports.json";
import { CashflowReport } from "./reports/CashflowReport";

const state = vi.hoisted(() => ({
  track: vi.fn(),
  viewer: 2,
  demo: false,
  fetching: false,
  placeholder: false,
  filters: {} as ReportFilters,
}));
vi.mock("@/lib/analytics/track", () => ({ track: state.track }));
vi.mock("@/components/activation/McpDiscoveryCard", () => ({
  McpDiscoveryCard: () => <a href="#settings">Connect AI</a>,
}));
vi.mock("@/lib/api/account/useAccounts", () => ({
  default: () => ({ data: { accounts: [{ accountKey: 7 }] } }),
}));
vi.mock("@/lib/api/user-preferences/useUserPreferences", () => ({
  default: () => ({ data: { previewFeatures: false } }),
}));
vi.mock("@/components/reports/filters/ReportFiltersBar", () => ({ ReportFiltersBar: () => null }));
vi.mock("@/components/reports/reports", async () => ({
  ...await import("./reports/CashflowReport"),
  SpendingByCategoryReport: () => null,
  SankeyReport: () => null,
  MonthComparisonReport: () => null,
  SpendingVsNormalReport: () => null,
  NetWorthHistoryReport: () => null,
  BudgetVsActualReport: () => null,
  PortfolioPerformanceReport: () => null,
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(location.search),
}));
vi.mock("@/i18n/navigation", () => ({ useRouter: () => ({}) }));
vi.mock("@/lib/api/household/useHousehold", () => ({
  default: () => ({
    isSuccess: true,
    data: {
      viewerAppuserKey: state.viewer,
      members: [
        { appuserKey: 1, role: "owner" },
        { appuserKey: 2, role: "viewer" },
      ],
    },
  }),
}));
vi.mock("@/lib/api/user/useProfile", () => ({
  default: () => ({ data: { demo: state.demo } }),
}));
vi.mock("@/components/ui/charts", () => ({
  ComposedAreaBarChartBase: () => null,
  useChartFormatters: () => ({ formatChartMonth: String }),
}));
vi.mock("@/lib/api/reports/cashflow", () => ({
  default: (filters: ReportFilters) => {
    state.filters = filters;
    const december = {
      month: "2026-12-01T00:00:00.000Z",
      income: 705,
      expenses: 212,
      net: 493,
    };
    const november = {
      month: "2026-11-01T00:00:00.000Z",
      income: 500,
      expenses: 300,
      net: 200,
    };
    return {
      isPlaceholderData: state.placeholder,
      isFetching: state.fetching,
      data: {
        filters,
        completeness: {
          currencyCode: "GBP",
          isComplete: true,
          unconvertedTransactions: 0,
        },
        data:
          new Date(filters.fromDate!) < new Date(2026, 11, 1)
            ? [november, december]
            : [december],
      },
    };
  },
  getCashflow: vi.fn(),
}));

const locales = { en, es, fr, it, pt };
function report(locale: keyof typeof locales = "en") {
  return (
    <NextIntlClientProvider
      locale={locale}
      messages={{ ...common, ...locales[locale] }}
    >
      <CashflowReport />
    </NextIntlClientProvider>
  );
}

let intersect: (visible: boolean) => void;
beforeEach(() => {
  state.track.mockClear();
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: (entries: object[]) => void) {
      intersect = (visible) => callback([{ isIntersecting: visible, intersectionRatio: visible ? 1 : 0 }]);
    }
    observe() {}
    disconnect() {}
  });
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2027, 0, 1, 0, 15));
  history.replaceState(
    null,
    "",
    "/en/reports?member=2&accounts=7&tags=9&merchants=4&categories=8&currency=USD",
  );
});

afterEach(() => {
  cleanup();
  writePrivacyMode(false);
  localStorage.clear();
  state.viewer = 2;
  state.demo = state.fetching = state.placeholder = false;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("Reports offers AI connections only after the monthly review clears", () => {
  state.viewer = 1;
  const page = () => (
    <NextIntlClientProvider locale="en" messages={{ ...common, ...en }}>
      <ReportsPage />
    </NextIntlClientProvider>
  );
  state.fetching = true;
  const view = render(page());
  const links = () => screen.queryAllByRole("link", { name: "Connect AI" });
  assert.equal(links().length, 0);
  state.fetching = false;
  view.rerender(page());
  assert.equal(links().length, 0);
  fireEvent.click(screen.getByRole("button", { name: "Dismiss monthly review" }));
  assert.equal(links().length, 1);
  assert.ok(screen.getByTestId("cashflow-report"));
});

test("a viewer opens December cash flow with the same filters and sees just that month's result", () => {
  const view = render(report());
  const summary = screen.getByRole("region", { name: /December 2026/ });
  assert.match(
    summary.textContent!,
    /£705\.00.*£212\.00.*lower.*November 2026/,
  );
  const original = state.filters;
  intersect(false);
  assert.equal(state.track.mock.calls.length, 0);
  intersect(true);
  intersect(true);
  fireEvent.click(screen.getByRole("button", { name: "View monthly report" }));
  view.rerender(report());
  assert.deepEqual(state.filters, {
    ...original,
    memberKeys: ["2"],
    fromDate: new Date(2026, 11, 1).toISOString(),
    toDate: new Date(2026, 11, 31, 23, 59, 59, 999).toISOString(),
  });
  assert.equal(document.activeElement, screen.getByTestId("cashflow-report"));
  assert.match(screen.getByTestId("cashflow-report").textContent!, /£493\.00/);
  assert.equal(screen.queryByRole("region", { name: /December 2026/ }), null);
  intersect(false);
  assert.equal(state.track.mock.calls.length, 2);
  intersect(true);
  intersect(true);
  assert.deepEqual(state.track.mock.calls, ["shown", "clicked", "completed"].map(action => [
    "in_app_nudge_interacted", { action, nudge: "monthly_review" },
  ]));
});

test("dismissal survives reopening only in the same scope and stores no totals", () => {
  const view = render(report());
  fireEvent.click(
    screen.getByRole("button", { name: "Dismiss monthly review" }),
  );
  view.unmount();
  const next = render(report());
  assert.equal(screen.queryByText(/Monthly review/), null);
  assert.deepEqual(state.track.mock.calls.map(([, event]) => event.action), ["shown", "dismissed"]);
  assert.match(localStorage.getItem(localStorage.key(0)!)!, /^\d+$/);
  state.viewer = 1;
  next.rerender(report());
  assert.ok(screen.getByRole("heading", { name: /Monthly review/ }));
});

test("removes the entire review in privacy mode and during access or scope changes", () => {
  const view = render(report());
  act(() => writePrivacyMode(true));
  assert.equal(screen.queryByText(/lower than/), null);
  act(() => writePrivacyMode(false));
  assert.ok(screen.getByText(/lower than/));
  for (const key of ["fetching", "placeholder", "demo"] as const) {
    state[key] = true;
    view.rerender(report());
    assert.equal(screen.queryByText(/Monthly review/), null);
    state[key] = false;
  }
  state.viewer = 99;
  view.rerender(report());
  assert.equal(screen.queryByText(/Monthly review/), null);
});

for (const locale of Object.keys(locales) as (keyof typeof locales)[]) {
  test(`labels the month and both controls in ${locale}`, () => {
    render(report(locale));
    const text = locales[locale].reports.monthReview;
    const label = new Intl.DateTimeFormat(locale, {
      month: "long",
      year: "numeric",
    }).format(new Date(2026, 11, 1));
    assert.ok(
      screen.getByRole("heading", {
        name: text.title.replace("{month}", label),
      }),
    );
    assert.ok(screen.getByRole("button", { name: text.open }));
    assert.ok(screen.getByRole("button", { name: text.dismiss }));
  });
}

test.each(["masked", "viewer", "background", "direct", "placeholder"])(
  "opening the month cannot complete a different or unavailable visit (%s)", reason => {
    const view = render(report());
    fireEvent.click(screen.getByRole("button", { name: "View monthly report" }));
    if (reason === "masked") act(() => writePrivacyMode(true));
    if (reason === "viewer") state.viewer = 1;
    if (reason === "background") window.dispatchEvent(new Event("pagehide"));
    if (reason === "direct") view.unmount();
    if (reason === "placeholder") state.placeholder = true;
    if (reason === "direct") render(report());
    else view.rerender(report());
    intersect(true);
    assert.deepEqual(state.track.mock.calls.map(([, event]) => event.action), ["shown", "clicked"]);
  },
);
