// @vitest-environment jsdom
import assert from "node:assert/strict";

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { AxiosError, AxiosHeaders, type AxiosInstance } from "axios";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, beforeEach, test, vi } from "vitest";

import { rateLimitCoordinator } from "@/lib/api/rate-limit-coordinator";

import enAdmin from "../../../../../messages/en/admin.json";
import enCommon from "../../../../../messages/en/common.json";

const { api, NOT_FOUND, refresh } = vi.hoisted(() => ({
  api: { get: vi.fn() },
  NOT_FOUND: new Error("NEXT_NOT_FOUND"),
  refresh: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/i18n/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw NOT_FOUND;
  },
}));
vi.mock("@/lib/api/api-server", () => ({
  getServerApi: () => Promise.resolve(api as unknown as AxiosInstance),
}));
// The shell and the privacy boundary are beside the point here.
vi.mock("@/components/layout/AppShell", () => ({
  default: ({ children }: { children: ReactNode }) => (
    <div data-testid="shell">{children}</div>
  ),
}));
vi.mock("@/lib/privacy/PrivacyModeBoundary", () => ({
  PrivacyModeBoundary: ({ children }: { children: ReactNode }) => children,
}));

import AdminBankSyncPage from "./page";

const params = Promise.resolve({ locale: "en" });

function apiError(status: number, retryAfter = 60) {
  return new AxiosError("failed", String(status), undefined, undefined, {
    config: { headers: new AxiosHeaders() },
    data:
      status === 429
        ? { family: "adminApi", retryAfter, message: "private diagnostic" }
        : {},
    headers: {},
    status,
    statusText: String(status),
  });
}

const HEALTH = {
  connections: {
    byStatus: { authorized: 0, created: 0, error: 0, expired: 0, linked: 1 },
    failing: 0,
    total: 1,
  },
  failingThresholdHours: 48,
  generatedAt: "2026-11-12T12:00:00.000Z",
  incidentsByErrorCode: { last24Hours: [], last7Days: [] },
  institutions: [],
  successRateWindowDays: 7,
};
const FAILING = {
  connections: [],
  generatedAt: "2026-11-12T12:00:00.000Z",
  thresholdHours: 48,
};

beforeEach(() => {
  api.get.mockReset();
  refresh.mockReset();
});
afterEach(() => {
  cleanup();
  rateLimitCoordinator.noteRecovered();
  vi.useRealTimers();
});

async function renderPage() {
  const page = await AdminBankSyncPage({ params });
  render(
    <NextIntlClientProvider
      locale="en"
      messages={{ ...enCommon, ...enAdmin }}
      timeZone="UTC"
    >
      {page}
    </NextIntlClientProvider>,
  );
}

for (const limited of ["/health", "/failing"]) {
  test(`an authorized read and a throttled ${limited} show only a manual retry`, async () => {
    vi.useFakeTimers();
    api.get.mockImplementation(async (path: string) => {
      if (path.endsWith(limited)) throw apiError(429, 810);
      return { data: path.endsWith("/failing") ? FAILING : HEALTH };
    });
    await renderPage();
    screen.getByRole("heading", { name: "Bank sync health" });
    screen.getByText("Available again in 810s");
    assert.ok(!screen.queryByText("Connections"));
    assert.ok(!screen.queryByText("private diagnostic"));
    assert.ok(!screen.queryByRole("button", { name: "Try again" }));
    act(() => {
      vi.advanceTimersByTime(810000);
    });
    assert.equal(refresh.mock.calls.length, 0);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    assert.equal(refresh.mock.calls.length, 1);
    assert.equal(api.get.mock.calls.length, 2);
  });
}

test("a confirmed admin refreshing during the window can still retry", async () => {
  api.get
    .mockRejectedValueOnce(apiError(429, 24))
    .mockRejectedValueOnce(apiError(429, 25))
    .mockResolvedValueOnce({ data: { profile: { instanceAdmin: true } } });
  await renderPage();
  screen.getByText("Available again in 25s");
  assert.deepEqual(api.get.mock.calls[2], [
    "/v1/user/me/profile",
    { params: { include: "instanceAdmin" } },
  ]);
});

test("a 404 on either read wins over a 429, even if the 429 arrived first", async () => {
  for (const [first, second] of [
    [429, 404],
    [404, 429],
  ]) {
    api.get
      .mockRejectedValueOnce(apiError(first))
      .mockRejectedValueOnce(apiError(second));
    await assert.rejects(
      AdminBankSyncPage({ params }),
      (error) => error === NOT_FOUND,
    );
  }
  assert.equal(api.get.mock.calls.length, 4);
});

test("two pre-authentication 429s never reveal the route without fresh confirmation", async () => {
  for (const profile of [
    {},
    { instanceAdmin: false },
    { instanceAdmin: "true" },
    null,
  ]) {
    api.get
      .mockRejectedValueOnce(apiError(429))
      .mockRejectedValueOnce(apiError(429));
    if (profile) api.get.mockResolvedValueOnce({ data: { profile } });
    else api.get.mockRejectedValueOnce(apiError(429));
    await assert.rejects(
      AdminBankSyncPage({ params }),
      (error) => error === NOT_FOUND,
    );
  }
});

test("a person the API does not treat as an instance admin gets the not-found page", async () => {
  api.get.mockRejectedValue(apiError(404));

  await assert.rejects(
    AdminBankSyncPage({ params }),
    (error) => error === NOT_FOUND,
  );
});

test("any other API failure is an error, not a not-found", async () => {
  api.get.mockRejectedValue(apiError(500));

  await assert.rejects(
    AdminBankSyncPage({ params }),
    (error) => error !== NOT_FOUND,
  );
});

test("an instance admin gets the health page inside the app shell", async () => {
  api.get.mockImplementation((path: string) =>
    Promise.resolve({ data: path.endsWith("/failing") ? FAILING : HEALTH }),
  );

  await renderPage();

  screen.getByTestId("shell");
  screen.getByRole("heading", { level: 1, name: enAdmin.adminBankSync.title });
  assert.deepEqual(api.get.mock.calls.map(([path]) => path).sort(), [
    "/v1/admin/bank-sync/failing",
    "/v1/admin/bank-sync/health",
  ]);
});
