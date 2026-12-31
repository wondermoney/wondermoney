// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type {
  AnswerCommand,
  AnswerReport,
  HomeProgress,
} from "@wondermoney/shared/first-answer";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, test, vi } from "vitest";

import home from "../../messages/en/home.json";
import { FirstAnswer } from "./FirstAnswer";

const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock("@/lib/api/api", () => ({ default: { get, post } }));
vi.mock("@/lib/api/user/useProfile", () => ({
  default: () => ({ data: { reviewScope: "member" } }),
}));
vi.mock("@/lib/privacy/usePrivacyMode", () => ({
  usePrivacyMode: () => ({ hidden: false }),
}));
vi.mock("@/lib/analytics/track", () => ({ track: vi.fn() }));
vi.mock("@/components/ui/Link", () => ({ Link: "a" }));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function mount(report?: AnswerReport, settings = false, onShown?: (shown: boolean) => void) {
  const client = new QueryClient();
  render(
    <NextIntlClientProvider locale="en" messages={home}>
      <QueryClientProvider client={client}>
        <FirstAnswer report={report} settings={settings} onShown={onShown} />
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
  return userEvent.setup();
}

const ready: HomeProgress = {
  state: "ready",
  revision: "v1",
  summary: {
    total: 42,
    count: 1,
    currency: "EUR",
    account: "Everyday",
    from: "2026-07-01",
    to: "2026-07-12",
    categories: [
      { key: "1", name: "Groceries", amount: 42, count: 1, system: false },
    ],
  },
};

test("a report is earned on reveal and the next device can finish it", async () => {
  get.mockResolvedValue({ data: ready });
  post.mockImplementation(async (_, body: AnswerCommand) => ({
    data:
      body.action === "seen"
        ? { ...ready, state: "answered", revision: "v2" }
        : { state: "closed", revision: "v3" },
  }));
  const user = mount();
  await screen.findByText("2/3");
  expect(post).not.toHaveBeenCalled();
  await user.click(screen.getByText("See my spending"));
  await screen.findByText("Groceries");
  await screen.findByText("3/3");
  // Other setup may be unfinished beside it, so the card speaks for spending only.
  screen.getByText("Spending setup complete");
  expect(post.mock.calls.map(([, body]) => body)).toEqual([
    { action: "seen", revision: "v1" },
  ]);
  cleanup();
  get.mockResolvedValue({
    data: { ...ready, state: "answered", revision: "v2" },
  });
  const phone = mount();
  await phone.click(await screen.findByText("Done"));
  await waitFor(() => expect(screen.queryByText("3/3")).toBeNull());
  expect(post.mock.calls[1][1]).toEqual({ action: "close", revision: "v2" });
});

test("Later pauses setup across clients without counting the report", async () => {
  get.mockResolvedValue({ data: ready });
  post
    .mockResolvedValueOnce({ data: { state: "paused", revision: "v2" } })
    .mockResolvedValueOnce({ data: ready });
  const user = mount();
  await user.click(await screen.findByText("Later"));
  await user.click(await screen.findByText("Resume spending setup"));
  await screen.findByText("2/3");
  expect(post.mock.calls.map(([, body]) => body.action)).toEqual([
    "snooze",
    "resume",
  ]);
});

test("Home learns when the card shows its steps and when it is put away", async () => {
  get.mockResolvedValue({ data: ready });
  post.mockResolvedValue({ data: { state: "paused", revision: "v2" } });
  const shown = vi.fn();
  const user = mount(undefined, false, shown);
  await user.click(await screen.findByText("Later"));
  await screen.findByText("Resume spending setup");
  expect(shown.mock.calls).toEqual([[true], [false]]);
});

test.each(["disabled", "closed"])("a %s card leaves its steps to the checklist", async (state) => {
  get.mockResolvedValue({ data: { state, revision: "v2" } });
  const shown = vi.fn();
  mount(undefined, false, shown);
  await waitFor(() => expect(get).toHaveBeenCalled());
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(shown).not.toHaveBeenCalled();
});

test("an older server shows no card and no error", async () => {
  get.mockRejectedValue({ isAxiosError: true, response: { status: 404 } });
  const shown = vi.fn();
  mount(undefined, false, shown);
  await waitFor(() => expect(get).toHaveBeenCalled());
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(document.body.textContent).toBe("");
  expect(shown).not.toHaveBeenCalled();
});

test("a matching category report earns credit without rendering a second card", async () => {
  get.mockResolvedValue({ data: ready });
  post.mockResolvedValue({
    data: { ...ready, state: "answered", revision: "v2" },
  });
  mount({
    month: "2026-07",
    through: "2026-07-31",
    currency: "EUR",
    total: 42,
  });
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith("/v1/user/me/home-progress/actions", {
      action: "seen",
      revision: "v1",
      month: "2026-07",
    }),
  );
  expect(screen.queryByText("2/3")).toBeNull();
});

test("settings explain how to start without recording a report view", async () => {
  get.mockResolvedValue({ data: ready });
  mount(undefined, true);
  expect(await screen.findByText(/latest month with spending in Reports/)).toBeTruthy();
  expect(screen.getByText(/each full week with spending/)).toBeTruthy();
  expect(post).not.toHaveBeenCalled();
});
