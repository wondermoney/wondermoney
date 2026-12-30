// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, test, vi } from "vitest";

import { mobileStoreLinks } from "@/lib/mobile-app/store-links";

import common from "../../messages/en/common.json";
import home from "../../messages/en/home.json";
import { MobileCompanionCard } from "./MobileCompanionCard";

const state = vi.hoisted(() => ({ demo: false, get: vi.fn(), track: vi.fn() }));
vi.mock("@/lib/api/api", () => ({ default: { get: state.get } }));
vi.mock("@/lib/api/user/useProfile", () => ({
  default: () => ({ isSuccess: true, data: { demo: state.demo } }),
  useIsDemoProfile: () => state.demo,
}));
vi.mock("@/lib/auth/user-context", () => ({
  useUser: () => ({ id: "member" }),
}));
vi.mock("@/lib/analytics/track", () => ({ track: state.track }));
vi.mock("@/i18n/navigation", () => ({
  Link: (props: React.ComponentProps<"a">) => <a {...props} />,
}));

const apple = "https://apps.apple.com/app/id123";
const google = "https://play.google.com/store/apps/details?id=test.app";
const stores = { appStore: apple, googlePlay: google };

beforeEach(() => {
  const values = new Map<string, string>();
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    },
  });
  state.get.mockResolvedValue({ data: { eligible: true } });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  state.get.mockReset();
  state.track.mockReset();
  state.demo = false;
});

function show() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={{ ...common, ...home }}>
        <MobileCompanionCard stores={stores} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return client;
}

test("requires both store listings on the official HTTPS hosts", () => {
  assert.deepEqual(
    mobileStoreLinks({ APP_STORE_URL: apple, PLAY_STORE_URL: google }),
    stores,
  );
  assert.equal(mobileStoreLinks({ APP_STORE_URL: apple }), null);
  assert.equal(mobileStoreLinks({ PLAY_STORE_URL: google }), null);
  assert.equal(
    mobileStoreLinks({
      APP_STORE_URL: "https://example.test/id1",
      PLAY_STORE_URL: google,
    }),
    null,
  );
  assert.equal(
    mobileStoreLinks({
      APP_STORE_URL: apple,
      PLAY_STORE_URL: "javascript:void(0)",
    }),
    null,
  );
});

test("stays quiet in demo and until eligibility is confirmed", async () => {
  state.demo = true;
  show();
  assert.equal(state.get.mock.calls.length, 0);
  assert.equal(screen.queryAllByRole("complementary").length, 0);
  cleanup();
  state.demo = false;
  state.get.mockResolvedValue({ data: { eligible: false } });
  const client = show();
  await waitFor(() => assert.equal(client.isFetching(), 0));
  assert.equal(screen.queryAllByRole("complementary").length, 0);
  assert.deepEqual(state.track.mock.calls, []);
});

test("links to both stores and pairing, then disappears when mobile use is detected", async () => {
  const client = show();
  assert.equal(screen.queryAllByRole("complementary").length, 0);
  const links = await screen.findAllByRole("link");
  assert.deepEqual(
    links.map((link) => link.getAttribute("href")),
    [apple, google, "/settings?tab=security#mobile-pairing"],
  );
  for (const link of links) {
    link.addEventListener("click", (event) => event.preventDefault());
    fireEvent.click(link);
  }
  await act(() => client.refetchQueries());
  state.get.mockResolvedValue({ data: { eligible: false } });
  await act(() => client.refetchQueries());
  await waitFor(() =>
    assert.equal(screen.queryAllByRole("complementary").length, 0),
  );
  assert.deepEqual(
    state.track.mock.calls,
    ["shown", "clicked", "clicked", "clicked"].map((action) => [
      "in_app_nudge_interacted",
      { action, nudge: "mobile_companion" },
    ]),
  );
});

test("dismissal lasts exactly 90 days across visits in this browser", async () => {
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  show();
  fireEvent.click(await screen.findByRole("button"));
  assert.equal(screen.queryAllByRole("complementary").length, 0);
  assert.deepEqual(state.track.mock.calls.at(-1), [
    "in_app_nudge_interacted",
    { action: "dismissed", nudge: "mobile_companion" },
  ]);
  cleanup();
  const until = now + 90 * 86_400_000;
  clock.mockReturnValue(until - 1);
  show();
  assert.equal(state.get.mock.calls.length, 1);
  assert.equal(screen.queryAllByRole("complementary").length, 0);
  cleanup();
  clock.mockReturnValue(until);
  show();
  assert.ok(await screen.findByRole("complementary"));
});

test("the mounted card waits for the viewport and ignores repeated intersections", async () => {
  let intersect = (_visible: boolean) => {};
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        intersect = (isIntersecting) => callback([{ isIntersecting }]);
      }
      observe() {}
      disconnect() {}
    },
  );
  show();
  await screen.findByRole("complementary");
  intersect(false);
  assert.deepEqual(state.track.mock.calls, []);
  intersect(true);
  intersect(false);
  intersect(true);
  assert.deepEqual(state.track.mock.calls, [
    ["in_app_nudge_interacted", { nudge: "mobile_companion", action: "shown" }],
  ]);
});
