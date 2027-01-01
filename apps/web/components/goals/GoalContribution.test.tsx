// @vitest-environment jsdom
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
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { setAnalyticsCaptureContext } from "@/lib/analytics/capture-lifecycle";
import { setAnalyticsConsent } from "@/lib/analytics/consent";
import useGoals from "@/lib/api/goals/useGoals";
import { writePrivacyMode } from "@/lib/privacy/privacy-mode-store";

import en from "../../messages/en/common.json";
import pt from "../../messages/pt/common.json";
import { GoalContribution } from "./GoalContribution";

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), track: vi.fn() }));
const env = vi.hoisted(() => ({
  NEXT_PUBLIC_POSTHOG_KEY: "synthetic",
  NEXT_PUBLIC_ENABLE_ANALYTICS: "1",
}));
vi.mock("@/lib/utils/env", () => ({ env }));
vi.mock("posthog-js", () => ({
  default: { __loaded: true, capture: api.track },
}));
vi.mock("@/lib/api/api", () => ({ default: api }));

const goal = {
  goalKey: 3,
  name: "Reserve",
  priority: 2,
  status: "active",
  type: "save_up",
  targetAmount: 600,
  currencyCode: "EUR",
  summary: {
    status: "behind",
    progressPercentage: 50,
    availableAmount: 300,
    remainingToTarget: 300,
    monthlyShortfall: 25,
    requiredMonthlyContribution: 125,
    assignedThisMonth: 100,
  },
};
let balance: number;
let held: null | { amount: number; isComplete: boolean };
let scope: string;
let client: QueryClient;
const household = (role: string) => ({
  viewerAppuserKey: 1,
  members: [{ appuserKey: 1, role }],
});

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }));
  env.NEXT_PUBLIC_POSTHOG_KEY = "synthetic";
  setAnalyticsCaptureContext("synthetic", "ready");
  scope = "a".repeat(64);
  balance = 12.35;
  held = null;
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  api.get.mockImplementation(async (path: string) => {
    const responses: Record<string, unknown> = {
      "/v1/goals": { goals: [goal] },
      "/v1/account": { accounts: [], currencyCode: "EUR" },
      "/v1/goals/available-to-assign": {
        availableToAssign: balance,
        heldInBudget: held,
        isComplete: true,
        unconvertedAccounts: 0,
      },
      "/v1/household": household("owner"),
      "/v1/user/me/profile": { profile: { demo: false, reviewScope: scope } },
    };
    return { data: responses[path] };
  });
});

afterEach(() => {
  cleanup();
  setAnalyticsCaptureContext(undefined, "suppressed");
  client.clear();
  localStorage.clear();
  writePrivacyMode(false);
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

function List() {
  const goals = useGoals({ includeArchived: true });
  return <GoalContribution goals={goals} />;
}

function show(locale = "en") {
  render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider
        locale={locale}
        messages={locale === "pt" ? pt : en}
        timeZone="UTC"
      >
        <List />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

const actions = () => api.track.mock.calls.map(([, p]) => p.action);
const review = () =>
  screen.findByRole("button", { name: en.goals.contribution.review });
const submit = () =>
  screen.getByRole("button", { name: en.goals["assign-money"] });

it("says beside the suggestion and in its form what budget categories hold, without lowering it", async () => {
  held = { amount: 9.5, isComplete: true };
  show();
  const line = () => document.body.textContent?.match(/hold €9\.50/g)?.length;
  fireEvent.click(await review());
  expect(line()).toBe(2);
  expect(
    screen.getByRole<HTMLInputElement>("textbox", { name: en.goals.amount })
      .value,
  ).toBe("12.35");
});

it("says beside the suggestion and in its form when categories hold more than is available", async () => {
  held = { amount: 20, isComplete: true };
  show();
  fireEvent.click(await review());
  expect(
    document.body.textContent?.match(/hold €20\.00, more than is available/g),
  ).toHaveLength(2);
  expect(document.body.textContent).not.toContain("still included");
});

it("opens the editable assignment, cancels and sends a single smaller amount only on confirmation", async () => {
  show();
  fireEvent.click(await review());
  expect(
    screen.getByRole<HTMLInputElement>("textbox", { name: en.goals.amount })
      .value,
  ).toBe("12.35");
  fireEvent.keyDown(document, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(api.post).not.toHaveBeenCalled();
  expect(actions()).not.toContain("completed");
  fireEvent.click(await review());
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "16" } });
  fireEvent.click(submit());
  await screen.findByText(/12\.35/, {
    selector: '[data-slot="form-message"], [id$="-form-item-message"]',
  });
  expect(api.post).not.toHaveBeenCalled();
  expect(actions()).not.toContain("completed");
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "8.5" } });
  api.post.mockResolvedValue({
    data: { goal, summary: { ...goal.summary, assignedThisMonth: 108.5 } },
  });
  const button = submit();
  fireEvent.click(button);
  fireEvent.click(button);
  await waitFor(() => expect(localStorage.length).toBe(1));
  expect(
    api.track.mock.calls.map(([event, properties]) => [event, properties]),
  ).toEqual(
    ["shown", "clicked", "clicked", "completed"].map((action) => [
      "in_app_nudge_interacted",
      { nudge: "goal_contribution", action },
    ]),
  );
  expect(api.post.mock.calls).toEqual([
    [
      "/v1/goals/3/assign",
      { amount: 8.5, currency: "EUR" },
      expect.anything(),
    ],
  ]);
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("offers no more than a converted balance holds, and shows it in cents", async () => {
  balance = 12.3478;
  show();
  fireEvent.click(await review());
  expect(document.body.textContent).toContain("€12.34");
  expect(document.body.textContent).not.toMatch(/12\.347|12\.35/);
  const input = screen.getByRole<HTMLInputElement>("textbox");
  expect(input.value).toBe("12.34");
  fireEvent.change(input, { target: { value: "12.35" } });
  fireEvent.click(submit());
  await screen.findByText(en.goals.contribution.limit.replace("{amount}", "€12.34"));
  expect(api.post).not.toHaveBeenCalled();
});

it("rechecks a changed balance and discards the old amount without a write", async () => {
  show("pt");
  const button = () =>
    screen.findByRole("button", { name: pt.goals.contribution.review });
  fireEvent.click(await button());
  expect(screen.getByRole<HTMLInputElement>("textbox").value).toBe("12,35");
  balance = 7.5;
  fireEvent.click(
    screen.getByRole("button", { name: pt.goals["assign-money"] }),
  );
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  fireEvent.click(await button());
  expect(screen.getByRole<HTMLInputElement>("textbox").value).toBe("7,5");
  expect(api.post).not.toHaveBeenCalled();
  expect(actions()).not.toContain("completed");
});

it("removes the editable amount and action when privacy or membership changes", async () => {
  show();
  fireEvent.click(await review());
  act(() => writePrivacyMode(true));
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByText(goal.name)).toBeNull();
  act(() => writePrivacyMode(false));
  fireEvent.click(await review());
  client.setQueryData(["household"], household("viewer"));
  await waitFor(() => expect(screen.queryByRole("button")).toBeNull());
  expect(api.post).not.toHaveBeenCalled();
  expect(actions()).not.toContain("completed");
});

it("dismisses for the current membership only and saves no amounts or names", async () => {
  show();
  fireEvent.click(
    await screen.findByRole("button", { name: en.goals.contribution.dismiss }),
  );
  expect(screen.queryByRole("button")).toBeNull();
  expect(actions()).toEqual([
    "shown",
    "dismissed",
  ]);
  expect(localStorage.key(0)).toMatch(
    /^wm:goal-contribution\.a{64}\.\d{4}-\d{2}:dismissedUntil$/,
  );
  expect(localStorage.getItem(localStorage.key(0)!)).toMatch(/^\d+$/);
  scope = "b".repeat(64);
  await client.invalidateQueries({ queryKey: ["user", "me", "profile"] });
  expect(await review()).toBeTruthy();
});

it("does not submit across a change of signed-in membership", async () => {
  show();
  fireEvent.click(await review());
  scope = "b".repeat(64);
  fireEvent.click(submit());
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(api.post).not.toHaveBeenCalled();
  expect(localStorage.length).toBe(0);
  expect(actions()).not.toContain("completed");
});

it("keeps a rejected assignment editable without marking it as successful", async () => {
  show();
  api.post.mockRejectedValue(new Error("Availability changed"));
  fireEvent.click(await review());
  fireEvent.click(submit());
  await waitFor(() => expect(api.post).toHaveBeenCalledOnce());
  await waitFor(() => expect(submit().hasAttribute("disabled")).toBe(false));
  expect(screen.getByRole<HTMLInputElement>("textbox").value).toBe("12.35");
  expect(localStorage.length).toBe(0);
  expect(actions()).not.toContain("completed");
});

it.each(["denied", "unconfigured", "suppressed"])(
  "keeps reservations working with analytics %s",
  async (mode) => {
    if (mode === "denied") setAnalyticsConsent("denied");
    if (mode === "unconfigured") env.NEXT_PUBLIC_POSTHOG_KEY = "";
    if (mode === "suppressed")
      setAnalyticsCaptureContext("synthetic", "suppressed");
    show();
    fireEvent.click(await review());
    api.post.mockResolvedValue({ data: { goal } });
    fireEvent.click(submit());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.post).toHaveBeenCalledOnce();
    expect(api.track).not.toHaveBeenCalled();
  },
);
