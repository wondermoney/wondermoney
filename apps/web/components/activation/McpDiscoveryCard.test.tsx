// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ComponentProps } from "react";
import { afterEach, test, vi } from "vitest";

import { ANALYTICS_CONSENT_KEY } from "@/lib/analytics/consent";
import {
  instanceFeatures,
  queryClientWithInstance,
} from "@/lib/api/instance/instance-fixture";
import { userPreferencesQueryKeys } from "@/lib/api/user-preferences/queryKeys";
import {
  completeAiSignup,
  recordWebDay,
  rememberAiSignup,
} from "@/lib/reports/mcp-discovery";

import messages from "../../messages/en/connect-ai-client.json";
import { McpDiscoveryCard } from "./McpDiscoveryCard";

const { get, patch, track } = vi.hoisted(() => ({
  get: vi.fn(),
  patch: vi.fn(),
  track: vi.fn(),
}));
vi.mock("@/lib/api/api", () => ({ default: { get, patch } }));
vi.mock("@/lib/api/user/useProfile", () => ({
  default: () => ({ isSuccess: true, data: { demo: false } }),
}));
vi.mock("@/lib/analytics/track", () => ({ track }));
vi.mock("@/lib/auth/user-context", () => ({
  useUser: () => ({ id: "member" }),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: (props: ComponentProps<"a">) => <a {...props} />,
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
  sessionStorage.clear();
  localStorage.clear();
  vi.resetAllMocks();
});

function renderDiscovery({
  hidden = false,
  dismissed = false,
  oauth = true,
  eligible = true,
} = {}) {
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(
        private callback: (entries: { isIntersecting: boolean }[]) => void,
      ) {}
      observe() {
        this.callback([{ isIntersecting: true }]);
      }
      disconnect() {}
    },
  );
  const client = queryClientWithInstance(
    instanceFeatures({ mcp: true, mcpOAuth: oauth }),
  );
  const preferences = {
    aiHidden: hidden,
    previewFeatures: false,
    mcpDiscoveryDismissed: dismissed,
  };
  client.setQueryData(userPreferencesQueryKeys.all, preferences);
  client.setQueryDefaults(userPreferencesQueryKeys.all, {
    staleTime: Infinity,
  });
  get.mockImplementation(async (path: string) => ({
    data: path === "/v1/user/me/preferences" ? preferences : { eligible },
  }));
  patch.mockResolvedValue({
    data: { ...preferences, mcpDiscoveryDismissed: true },
  });
  return render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <McpDiscoveryCard />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

function days(count: number, id = "member") {
  for (let i = 1; i <= count; i++) recordWebDay(id, `2026-03-0${i}`);
}

test("only distinct active days for this account count, then the CTA opens OAuth and dismissal persists", async () => {
  days(5, "other");
  days(4);
  days(4);
  const first = renderDiscovery();
  assert.equal(get.mock.calls.length, 0);
  first.unmount();
  days(5);
  renderDiscovery();
  const link = await screen.findByRole("link");
  assert.equal(
    link.getAttribute("href"),
    "/settings?tab=api-tokens&connect=oauth",
  );
  link.addEventListener("click", (event) => event.preventDefault());
  fireEvent.click(link);
  fireEvent.click(screen.getByRole("button"));
  await waitFor(() => assert.ok(!screen.queryByRole("link")));
  assert.deepEqual(patch.mock.calls, [
    ["/v1/user/me/preferences", { mcpDiscoveryDismissed: true }],
  ]);
  assert.deepEqual(
    track.mock.calls,
    ["shown", "clicked", "dismissed"].map((action) => [
      "in_app_nudge_interacted",
      { action, nudge: "ai_connections" },
    ]),
  );
});

test("a consented AI signup can see the offer early, but only after activation and without a connection", async () => {
  rememberAiSignup(true);
  completeAiSignup("member");
  const blocked = renderDiscovery({ eligible: false });
  await waitFor(() => assert.equal(get.mock.calls.length, 1));
  assert.equal(screen.queryByRole("link"), null);
  blocked.unmount();
  renderDiscovery();
  await screen.findByRole("link");
});

test("a consented AI arrival on another page carries through to Reports in the same session", async () => {
  window.history.replaceState(null, "", "/?referrer_class=ai_assistant");
  days(1);
  window.history.replaceState(null, "", "/reports");
  renderDiscovery();
  await screen.findByRole("link");
});

test("no attribution shortcut without consent or across accounts", () => {
  rememberAiSignup(true);
  completeAiSignup("other");
  const first = renderDiscovery();
  assert.equal(get.mock.calls.length, 0);
  first.unmount();
  rememberAiSignup(true);
  localStorage.setItem(ANALYTICS_CONSENT_KEY, "off");
  completeAiSignup("member");
  renderDiscovery();
  assert.equal(get.mock.calls.length, 0);
});

test("a failed dismissal leaves a retry and does not report a saved preference", async () => {
  days(5);
  renderDiscovery();
  patch.mockRejectedValueOnce(new Error("offline"));
  fireEvent.click(await screen.findByRole("button"));
  await screen.findByRole("alert");
  assert.ok(screen.getByRole("button"));
  assert.equal(track.mock.calls.length, 1);
  fireEvent.click(screen.getByRole("button"));
  await waitFor(() => assert.ok(!screen.queryByRole("link")));
  assert.deepEqual(
    track.mock.calls,
    ["shown", "dismissed"].map((action) => [
      "in_app_nudge_interacted",
      { action, nudge: "ai_connections" },
    ]),
  );
});

test.each([{ hidden: true }, { dismissed: true }, { oauth: false }])(
  "skips the check entirely for %o",
  (options) => {
    days(5);
    renderDiscovery(options);
    assert.equal(get.mock.calls.length, 0);
    assert.equal(track.mock.calls.length, 0);
  },
);
