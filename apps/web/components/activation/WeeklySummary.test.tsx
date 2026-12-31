// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { WeekEntry, WeekOverview } from "@wondermoney/shared/first-answer";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, test, vi } from "vitest";

import home from "../../messages/en/home.json";
import { WeeklySummary } from "./WeeklySummary";

const { get, post, privacy } = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  privacy: { hidden: false },
}));
vi.mock("@/lib/api/api", () => ({ default: { get, post } }));
vi.mock("@/lib/api/user/useProfile", () => ({
  default: () => ({ data: { reviewScope: "member" } }),
}));
vi.mock("@/lib/api/user-preferences/useUserPreferences", () => ({
  default: () => ({}),
}));
vi.mock("@/lib/privacy/usePrivacyMode", () => ({
  usePrivacyMode: () => privacy,
}));
vi.mock("@/lib/analytics/track", () => ({ track: vi.fn() }));

const entry: WeekEntry = {
  ref: "week",
  from: "2026-01-05",
  to: "2026-01-11",
  revision: "r1",
  status: "ready",
};
const previous: WeekEntry = {
  ref: "old",
  from: "2025-12-29",
  to: "2026-01-04",
  revision: "r0",
  status: "finished",
};
const ready: WeekOverview = {
  started: true,
  month: "2026-01",
  completed: 1,
  current: entry,
  history: [previous],
};
const summary = {
  account: "Everyday",
  total: 94,
  currency: "EUR",
  count: 3,
  categories: [
    { amount: 43, key: "1", name: "Groceries", system: false, count: 1 },
  ],
};
function mount(
  overview: WeekOverview = ready,
  reports = false,
  homeBlocked = false,
  client = new QueryClient(),
) {
  get.mockImplementation(async (path: string) => ({
    data: path.endsWith("/week")
      ? { entry, summary, comparison: { ...previous, difference: 12 } }
      : path.endsWith("/old")
        ? { entry: previous }
        : overview,
  }));
  render(
    <NextIntlClientProvider locale="en" messages={home}>
      <QueryClientProvider client={client}>
        <WeeklySummary reports={reports} homeBlocked={homeBlocked}>
          Setup
        </WeeklySummary>
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
  return userEvent.setup();
}

afterEach(() => {
  cleanup();
  privacy.hidden = false;
  vi.resetAllMocks();
});

test("reading is reversible and only an acknowledged finish increases the monthly count", async () => {
  const user = mount();
  await user.click(await screen.findByText("Review my week"));
  await screen.findByText("Groceries");
  expect(screen.getByText(/more than/)).toBeTruthy();
  await user.click(screen.getByText("Back"));
  expect(post).not.toHaveBeenCalled();
  await user.click(screen.getByText("Review my week"));
  const finished = { ...entry, status: "finished" };
  post.mockResolvedValueOnce({
    data: {
      ...ready,
      current: finished,
      history: [finished, previous],
      completed: 2,
    },
  });
  await user.click(await screen.findByText("Finish review"));
  await screen.findByText("You’re caught up.");
  expect(screen.getByText(/2 reviews/)).toBeTruthy();
  expect(post.mock.calls[0][1]).toEqual({ action: "finish", revision: "r1" });
});
test("a skipped week stays neutral until the member explicitly reopens it", async () => {
  const user = mount();
  const skipped = { ...entry, status: "skipped", revision: "r2" };
  post
    .mockResolvedValueOnce({
      data: { ...ready, current: skipped, history: [skipped, previous] },
    })
    .mockResolvedValueOnce({ data: ready });
  await user.click(await screen.findByText("Skip this week"));
  await user.click(await screen.findByText("Reopen this week"));
  await screen.findByText("Review my week");
  expect(post.mock.calls[1][1]).toEqual({ action: "reopen", revision: "r2" });
  expect(screen.getByText(/1 review/)).toBeTruthy();
});
test("history keeps completed dates when the original payments cannot be shown", async () => {
  const user = mount({ ...ready, current: undefined }, true);
  await user.click(await screen.findByText(/Dec 29/));
  await screen.findByText(/no longer available/);
  expect(screen.queryByText("Finish review")).toBeNull();
});
test("privacy mode prevents a detail fetch and a hidden completion", async () => {
  privacy.hidden = true;
  const user = mount();
  await user.click(await screen.findByText("Review my week"));
  await screen.findByText(/Show amounts/);
  expect(get).toHaveBeenCalledTimes(1);
  expect(screen.queryByText("Finish review")).toBeNull();
});
test("a review finished on the phone stays read-only even with an older breakdown", async () => {
  const finished: WeekEntry = { ...entry, status: "finished", revision: "r2" };
  const user = mount({
    ...ready,
    current: finished,
    history: [finished, previous],
    completed: 2,
  });
  await user.click(await screen.findByText("View summary"));
  await screen.findByText("Groceries");
  expect(screen.queryByText("Finish review")).toBeNull();
  expect(post).not.toHaveBeenCalled();
});

test("a failed finish offers recovery and leaves the week ready", async () => {
  const user = mount();
  post.mockRejectedValueOnce(new Error("offline"));
  await user.click(await screen.findByText("Review my week"));
  await user.click(await screen.findByText("Finish review"));
  await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
  expect(screen.queryByText("You’re caught up.")).toBeNull();
});

test("revoked access hides an open summary on the next refresh", async () => {
  const client = new QueryClient();
  const user = mount(ready, false, false, client);
  await user.click(await screen.findByText("Review my week"));
  await screen.findByText("Groceries");
  get.mockRejectedValueOnce({ isAxiosError: true, response: { status: 404 } });
  await client.invalidateQueries({
    queryKey: ["reports", "weekly-reviews", "member", "list"],
  });
  await waitFor(() => expect(screen.queryByText("Groceries")).toBeNull());
  expect(screen.queryByText("Finish review")).toBeNull();
});

test("a blocked Home invitation stays hidden while Reports remains available", async () => {
  mount(ready, false, true);
  await waitFor(() => expect(get).toHaveBeenCalled());
  expect(screen.queryByText("Review my week")).toBeNull();
  cleanup();
  mount(ready, true, true);
  expect(await screen.findByText("Review my week")).toBeTruthy();
});

test("the Home switch leaves the current week in Reports", async () => {
  const overview = { ...ready, started: false, current: undefined, reportsCurrent: entry };
  const client = new QueryClient();
  mount(overview, false, false, client);
  await waitFor(() => expect(client.isFetching()).toBe(0));
  expect(screen.queryByText("Review my week")).toBeNull();
  cleanup();
  mount(overview, true);
  expect(await screen.findByText("Review my week")).toBeTruthy();
});
