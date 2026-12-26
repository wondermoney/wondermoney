// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { StrictMode } from "react";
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

beforeEach(() => {
  h.consent = "granted";
  h.enabled = true;
  h.track.mockReset();
});
afterEach(cleanup);

it("counts a visit from an email once, and takes only the campaign out of the address", () => {
  open(`/en?start=import&${UTM}activation_first_account&next=%2Fen#top`);
  const { unmount } = render(
    <StrictMode>
      <EmailLinkVisit />
    </StrictMode>,
  );
  unmount();
  render(<EmailLinkVisit />);

  expect(h.track.mock.calls).toEqual([
    ["email_link_opened", { campaign: "activation_first_account" }],
  ]);
  expect(address()).toBe("/en?start=import&next=%2Fen#top");
});

it("takes the campaign out of the router's address too, so a filter written later does not bring it back", () => {
  // No Next router runs here. This follows the rule of its patched `replaceState` (next's
  // `app-router.js`): a write that carries the router's own `__NA` state moves only the address
  // bar, and any other also updates what `useSearchParams` returns.
  window.history.replaceState(
    { __NA: true },
    "",
    `/en/budgets?view=year&${UTM}budget_alert`,
  );
  let searchParams = new URLSearchParams(window.location.search);
  const write = window.history.replaceState.bind(window.history);
  const patched = vi
    .spyOn(window.history, "replaceState")
    .mockImplementation((state, unused, url) => {
      if (!state?.__NA && url)
        searchParams = new URL(url, window.location.href).searchParams;
      write(state?.__NA ? state : { ...state, __NA: true }, unused, url);
    });

  render(<EmailLinkVisit />);
  // As `useMemberFilter` writes it.
  const params = new URLSearchParams(searchParams.toString());
  params.set("member", "7");
  window.history.replaceState(null, "", `?${params}`);
  patched.mockRestore();

  expect(address()).toBe("/en/budgets?view=year&member=7");
});

it.each([
  ["with analytics turned off", () => (h.consent = "denied")],
  ["without analytics configured", () => (h.enabled = false)],
])("sends nothing %s, and still cleans the address", (_case, given) => {
  given();
  open(`/en/accounts/12?tab=statements&${UTM}card_payment_reminder`);
  render(<EmailLinkVisit />);

  expect(h.track).not.toHaveBeenCalled();
  expect(address()).toBe("/en/accounts/12?tab=statements");
});

it("sends no campaign the catalogue does not list", () => {
  open(`/en?${UTM}person%40example.com`);
  render(<EmailLinkVisit />);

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
    expect(address()).toBe(other);
    cleanup();
  }
  expect(h.track).not.toHaveBeenCalled();
});

it("waits for the browser's choice before touching the address", () => {
  h.consent = null;
  open(`/en/budgets?${UTM}budget_alert`);
  const { rerender } = render(<EmailLinkVisit />);
  expect(address()).toContain("utm_campaign=budget_alert");

  h.consent = "granted";
  rerender(<EmailLinkVisit />);
  expect(h.track).toHaveBeenCalledTimes(1);
});
