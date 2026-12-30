// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, test, vi } from "vitest";

import { inspectionViewport } from "./inspection-test-utils";
import { useInspection } from "./useInspection";

const h = vi.hoisted(() => ({
  track: vi.fn(),
  installed: true,
  granted: true,
  owner: 1,
  account: { distinctId: "reader" as string | null, enabled: true, available: true },
}));
vi.mock("./track", () => ({ track: h.track }));
vi.mock("./consent", () => ({ useAnalyticsConsent: () => h.granted ? "granted" : "denied" }));
vi.mock("@/lib/utils/analytics-enabled", () => ({ isAnalyticsEnabled: () => h.installed }));
vi.mock("@/lib/api/service-analytics/useServiceAnalytics", () => ({
  useServiceAnalytics: () => ({ isSuccess: true, data: h.account }),
}));
vi.mock("@/lib/api/household/useHousehold", () => ({
  default: () => ({ data: { members: [{ role: "owner", appuserKey: h.owner }] } }),
}));

function Review() {
  const { offer, detail, request } = useInspection("recurring_change", true);
  return (
    <>
      <div ref={offer}><button onClick={request}>Inspect</button></div>
      <dl ref={detail} />
    </>
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  h.track.mockReset();
  h.installed = h.granted = true;
  h.account = { distinctId: "reader", enabled: true, available: true };
});

test.each([
  ["disabled build", () => { h.installed = false; }],
  ["usage off", () => { h.granted = false; }],
  ["service objection", () => { h.account.enabled = false; }],
  ["demo", () => { h.account.distinctId = null; }],
  ["unconfigured server", () => { h.account.available = false; }],
] as const)("%s keeps inspection silent", (_, disable) => {
  disable();
  inspectionViewport();
  const view = render(<Review />);
  fireEvent.click(view.getByRole("button"));
  assert.equal(h.track.mock.calls.length, 0);
});

test("a delayed detail callback cannot cross household or identity changes", () => {
  const visible = inspectionViewport();
  const view = render(<Review />);
  for (const change of [() => { h.owner++; }, () => { h.account.distinctId = "other"; }]) {
    const button = view.getByRole("button");
    visible(button.parentElement!);
    fireEvent.click(button);
    change();
    view.rerender(<Review />);
    visible(view.container.querySelector("dl")!);
  }
  assert.deepEqual(h.track.mock.calls.map(([, event]) => event.action), ["shown", "clicked", "shown", "clicked"]);
});
