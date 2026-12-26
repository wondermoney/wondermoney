// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { type PropsWithChildren, StrictMode, useEffect } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import EmailLinkVisit from "./EmailLinkVisit";

const h = vi.hoisted(() => ({
  consent: "granted" as null | string,
  enabled: true,
  track: vi.fn(),
}));

vi.mock("@/lib/analytics/consent", () => ({
  useAnalyticsConsent: () => h.consent,
}));
vi.mock("@/lib/utils/analytics-enabled", () => ({
  isAnalyticsEnabled: () => h.enabled,
}));
vi.mock("@/lib/analytics/track", () => ({ track: h.track }));

const UTM = "utm_source=wondermoney&utm_medium=email&utm_campaign=";
const open = (address: string) =>
  window.history.replaceState(null, "", address);
const address = () =>
  `${window.location.pathname}${window.location.search}${window.location.hash}`;

/**
 * What Next's router does to the history (next's `app-router.js`), as none runs here. From its own
 * effect on, which runs after its children's, a write keeps the router's state and updates what
 * `useSearchParams` returns, unless it carries that state (`__NA`): then only the address moves.
 */
const router = { searchParams: new URLSearchParams() };
const openWithRouter = (address: string) => {
  window.history.replaceState({ __NA: true, tree: "budgets" }, "", address);
  router.searchParams = new URLSearchParams(window.location.search);
};
function Router({ children }: PropsWithChildren) {
  useEffect(() => {
    const write = window.history.replaceState.bind(window.history);
    window.history.replaceState = (state, unused, url) => {
      if (state?.__NA) return write(state, unused, url);
      if (url)
        router.searchParams = new URL(url, window.location.href).searchParams;
      write({ ...state, ...window.history.state }, unused, url);
    };
  }, []);
  return children;
}

beforeEach(() => {
  vi.useFakeTimers();
  h.consent = "granted";
  h.enabled = true;
  h.track.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  Reflect.deleteProperty(window.history, "replaceState");
});

it("counts a visit from an email once, and takes only the campaign out of the address", () => {
  open(`/en?start=import&${UTM}activation_first_account&next=%2Fen#top`);
  const { unmount } = render(
    <StrictMode>
      <EmailLinkVisit />
    </StrictMode>,
  );
  vi.runAllTimers();
  unmount();
  render(<EmailLinkVisit />);
  vi.runAllTimers();

  expect(h.track.mock.calls).toEqual([
    ["email_link_opened", { campaign: "activation_first_account" }],
  ]);
  expect(address()).toBe("/en?start=import&next=%2Fen#top");
});

it("takes the campaign out of the router's address too, so a filter written later does not bring it back", () => {
  openWithRouter(`/en/budgets?view=year&${UTM}budget_alert`);

  render(<EmailLinkVisit />, { wrapper: Router });
  vi.runAllTimers();
  // As `useMemberFilter` writes it.
  const params = new URLSearchParams(router.searchParams);
  params.set("member", "7");
  window.history.replaceState(null, "", `?${params}`);

  expect(address()).toBe("/en/budgets?view=year&member=7");
});

it("keeps the state Next's Back button needs, on a page React had to build again", () => {
  openWithRouter(`/en/budgets?${UTM}budget_alert`);

  // No hydration, so the choice is known on the first render, before the router's own effect.
  render(<EmailLinkVisit />, { wrapper: Router });
  vi.runAllTimers();

  expect(address()).toBe("/en/budgets");
  expect(window.history.state).toEqual({ __NA: true, tree: "budgets" });
});

it.each([
  ["with analytics turned off", () => (h.consent = "denied")],
  ["without analytics configured", () => (h.enabled = false)],
])("sends nothing %s, and still cleans the address", (_case, given) => {
  given();
  open(`/en/accounts/12?tab=statements&${UTM}card_payment_reminder`);
  render(<EmailLinkVisit />);
  vi.runAllTimers();

  expect(h.track).not.toHaveBeenCalled();
  expect(address()).toBe("/en/accounts/12?tab=statements");
});

it("sends no campaign the catalogue does not list", () => {
  open(`/en?${UTM}person%40example.com`);
  render(<EmailLinkVisit />);
  vi.runAllTimers();

  expect(h.track).not.toHaveBeenCalled();
  expect(address()).toBe("/en");
});

it("leaves another site's campaign and a sign-in page's waiting link alone", () => {
  for (const other of [
    "/en?utm_source=example.com&utm_medium=email&utm_campaign=budget_alert",
    `/en/auth/login?next=${encodeURIComponent(`/en/budgets?${UTM}budget_alert`)}`,
  ]) {
    open(other);
    render(<EmailLinkVisit />);
    vi.runAllTimers();
    expect(address()).toBe(other);
    cleanup();
  }
  expect(h.track).not.toHaveBeenCalled();
});

it("waits for the browser's choice before touching the address", () => {
  h.consent = null;
  open(`/en/budgets?${UTM}budget_alert`);
  const { rerender } = render(<EmailLinkVisit />);
  vi.runAllTimers();
  expect(address()).toContain("utm_campaign=budget_alert");

  h.consent = "granted";
  rerender(<EmailLinkVisit />);
  vi.runAllTimers();
  expect(h.track).toHaveBeenCalledTimes(1);
});
