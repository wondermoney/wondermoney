// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createTranslator, NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import type { EmailNotificationPreferencesResponse } from "@/lib/api/email-notification-preferences/types";

import enMessages from "../../messages/en/common.json";
import Notifications from "./Notifications";

const state = vi.hoisted(() => ({
  query: {} as Record<string, unknown>,
  mutate: vi.fn(),
  mutation: {} as Record<string, unknown>,
}));

vi.mock("@/lib/api/email-notification-preferences/useEmailNotificationPreferences", () => ({
  default: () => state.query,
}));
vi.mock(
  "@/lib/api/email-notification-preferences/useUpdateEmailNotificationPreferences",
  () => ({
    default: () => ({
      mutate: state.mutate,
      reset: () => {},
      variables: state.mutation.variables,
      isPending: state.mutation.isPending ?? false,
      isError: state.mutation.isError ?? false,
      isSuccess: state.mutation.isSuccess ?? false,
    }),
  }),
);

afterEach(() => {
  cleanup();
  state.mutate.mockClear();
  state.mutation = {};
});

const t = createTranslator({
  locale: "en",
  messages: enMessages,
  namespace: "notificationPreferences",
});

/** Marketing opted out, so nothing is delivered — but the stored choices differ. */
const preferences: EmailNotificationPreferencesResponse = {
  budgetAlerts: { storedEnabled: true, effectiveEnabled: false, deliverySupported: true },
  weeklyInsights: { storedEnabled: false, effectiveEnabled: false, deliverySupported: true },
  monthlyStory: { storedEnabled: true, effectiveEnabled: false, deliverySupported: true },
  growth: { storedEnabled: true, effectiveEnabled: false },
  accountRecovery: { storedEnabled: true, effectiveEnabled: false },
  bankSyncAlerts: { storedEnabled: true, effectiveEnabled: false },
  creditCardDueReminders: { storedEnabled: true, effectiveEnabled: false },
  importReminders: { storedEnabled: true, effectiveEnabled: false },
  marketingOptOut: true,
};

function renderPanel(query: Record<string, unknown>) {
  state.mutation = (query.mutation as Record<string, unknown> | undefined) ?? {};
  state.query = { isPending: false, isError: false, isFetching: false, refetch: () => {}, ...query };
  render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <Notifications />
    </NextIntlClientProvider>,
  );
}

function streamSwitch(titleKey: "budgetAlerts.title" | "weeklyInsights.title" | "accountRecovery.title" | "bankSyncAlerts.title", on: boolean) {
  return screen.getByRole("switch", {
    name: t(on ? "toggleOffLabel" : "toggleOnLabel", { name: t(titleKey) }),
  });
}

test("each switch shows what the user chose, not whether mail is currently delivered", () => {
  renderPanel({ data: preferences });

  assert.equal(streamSwitch("budgetAlerts.title", true).getAttribute("aria-checked"), "true");
  assert.equal(streamSwitch("weeklyInsights.title", false).getAttribute("aria-checked"), "false");
  assert.equal(streamSwitch("accountRecovery.title", true).getAttribute("aria-checked"), "true");
  assert.equal(streamSwitch("bankSyncAlerts.title", true).getAttribute("aria-checked"), "true");
});

test("turning one category off sends only that category", async () => {
  renderPanel({ data: preferences });

  await userEvent.click(streamSwitch("budgetAlerts.title", true));

  assert.deepEqual(state.mutate.mock.calls, [[{ budgetAlertsEnabled: false }]]);
});

test("the monthly story shows its saved value and a toggle sends only that field", async () => {
  renderPanel({ data: preferences });
  const story = screen.getByRole("switch", { name: t("toggleOffLabel", { name: t("monthlyStory.title") }) });
  assert.equal(story.getAttribute("aria-checked"), "true");
  await userEvent.click(story);
  assert.deepEqual(state.mutate.mock.calls, [[{ monthlyStoryEnabled: false }]]);
});

test("a server without the monthly story toggle shows no row for it", () => {
  const { monthlyStory: _omitted, ...older } = preferences;
  renderPanel({ data: older });
  assert.equal(screen.queryByText(t("monthlyStory.title")), null);
});

test("card reminders show their saved value and a toggle sends only that field", async () => {
  renderPanel({ data: preferences });
  const reminder = screen.getByRole("switch", { name: t("toggleOffLabel", { name: t("creditCardDueReminders.title") }) });
  assert.equal(reminder.getAttribute("aria-checked"), "true");
  await userEvent.click(reminder);
  assert.deepEqual(state.mutate.mock.calls, [[{ creditCardDueRemindersEnabled: false }]]);
});

test("import reminders show their saved value and a toggle sends only that field", async () => {
  renderPanel({ data: preferences });
  const reminders = screen.getByRole("switch", { name: t("toggleOffLabel", { name: t("importReminders.title") }) });
  assert.equal(reminders.getAttribute("aria-checked"), "true");
  await userEvent.click(reminders);
  assert.deepEqual(state.mutate.mock.calls, [[{ importRemindersEnabled: false }]]);
});

test("a server without the import reminders shows no row for them", () => {
  const { importReminders: _omitted, ...older } = preferences;
  renderPanel({ data: older });
  assert.equal(screen.queryByText(t("importReminders.title")), null);
});

test("tips to get started show their saved value and a toggle sends only that field", async () => {
  renderPanel({ data: preferences });
  const tips = screen.getByRole("switch", { name: t("toggleOffLabel", { name: t("tipsToGetStarted.title") }) });
  assert.equal(tips.getAttribute("aria-checked"), "true");
  await userEvent.click(tips);
  assert.deepEqual(state.mutate.mock.calls, [[{ growthEmailsEnabled: false }]]);
});

test("card reminders read as paused while the global unsubscribe is on", () => {
  renderPanel({ data: preferences });
  const section = screen.getByRole("region", { name: t("creditCardDueReminders.title") });
  assert.ok(section.textContent?.includes(t("status.paused")));
});

test("shows no card reminder switch when an older API does not return the preference", () => {
  const { creditCardDueReminders: _omitted, ...olderPreferences } = preferences;
  renderPanel({ data: olderPreferences });
  assert.equal(
    screen.queryByRole("switch", { name: t("toggleOffLabel", { name: t("creditCardDueReminders.title") }) }),
    null,
  );
  assert.equal(screen.getAllByRole("switch").length, 8);
});

test("keeps the persisted value and exposes retry after a reminder save fails", () => {
  renderPanel({
    data: preferences,
    variables: { creditCardDueRemindersEnabled: false },
    mutation: { variables: { creditCardDueRemindersEnabled: false }, isError: true },
  });
  const reminder = screen.getByRole("switch", { name: t("toggleOffLabel", { name: t("creditCardDueReminders.title") }) });
  assert.equal(reminder.getAttribute("aria-checked"), "true");
  screen.getByRole("alert");
  screen.getByRole("button", { name: t("retry") });
});

test("the unsubscribe-from-everything switch sends only the opt-out flag", async () => {
  renderPanel({ data: preferences });

  await userEvent.click(
    screen.getByRole("switch", { name: t("marketingOptOut.toggleOffLabel") }),
  );

  assert.deepEqual(state.mutate.mock.calls, [[{ marketingOptOut: false }]]);
});

test("the master switch waits for an individual preference save", async () => {
  renderPanel({
    data: preferences,
    mutation: { variables: { budgetAlertsEnabled: false }, isPending: true },
  });
  const master = screen.getByRole<HTMLButtonElement>("switch", {
    name: t("marketingOptOut.toggleOffLabel"),
  });
  assert.equal(master.disabled, true);
  await userEvent.click(master);
  assert.equal(state.mutate.mock.calls.length, 0);
});

test("a failed refresh keeps the saved controls on screen with a warning", () => {
  renderPanel({ data: preferences, isError: true });

  screen.getByText(t("refreshWarning.title"));
  assert.equal(screen.getAllByRole("switch").length, 9);
});

test("a first load that fails offers a retry instead of the controls", () => {
  renderPanel({ data: undefined, isError: true });

  screen.getByText(t("loadError.title"));
  assert.equal(screen.queryAllByRole("switch").length, 0);
});
