// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, test, vi } from "vitest";

import { routing } from "@/i18n/routing";

import type common from "../../messages/en/common.json";
import type home from "../../messages/en/home.json";
import type navigation from "../../messages/en/navigation.json";
import { WeeklyReminder } from "./WeeklyReminder";

// Every locale's messages, one object per file, so a new locale is covered by existing.
const files = import.meta.glob<Record<string, unknown>>(
  "../../messages/*/{common,home,navigation}.json",
  { eager: true, import: "default" },
);
const messagesFor = (locale: string) => ({
  ...files[`../../messages/${locale}/common.json`],
  ...files[`../../messages/${locale}/home.json`],
  ...files[`../../messages/${locale}/navigation.json`],
}) as typeof home & typeof navigation & typeof common;

const { get, put } = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock("@/lib/api/api", () => ({ default: { get, put } }));
vi.mock("@/lib/api/user/useProfile", () => ({
  default: () => ({ data: { reviewScope: "member" } }),
}));
vi.mock("@/i18n/navigation", () => ({ Link: "a" }));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
const initial = { available: true, enabled: true, weeklyEmail: true };
function mount(locale = "en", state = initial) {
  get.mockResolvedValue({ data: state });
  render(
    <NextIntlClientProvider locale={locale} messages={messagesFor(locale)}>
      <QueryClientProvider client={new QueryClient()}>
        <WeeklyReminder />
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
  return userEvent.setup();
}
test("web can disable the selected phone and keeps the separate email settings link", async () => {
  const user = mount();
  put.mockResolvedValueOnce({ data: { ...initial, enabled: false } });
  await user.click(await screen.findByText("Turn off reminders"));
  expect(await screen.findByText(/To turn reminders on/)).toBeTruthy();
  expect(put).toHaveBeenCalledWith("/v1/user/me/weekly-reminder", {
    action: "disable",
  });
  expect(screen.getByText("Manage email").getAttribute("href")).toBe(
    "/settings?tab=notifications",
  );
  expect(screen.queryByText("Turn off reminders")).toBeNull();
});
test("a failed opt-out does not falsely say the phone is off", async () => {
  const user = mount();
  put.mockRejectedValueOnce(new Error("offline"));
  await user.click(await screen.findByText("Turn off reminders"));
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(
    screen.getByText("Reminders are on for your chosen phone."),
  ).toBeTruthy();
});
test.each(routing.locales)(
  "names the phone's menus as the menus name themselves in %s",
  async (locale) => {
    mount(locale, { ...initial, enabled: false });
    const { navigation, previewFeatures } = messagesFor(locale);
    const path = [
      navigation.settings,
      navigation.appearance,
      previewFeatures.title,
    ].join(" → ");
    expect(
      await screen.findByText((text) => text.includes(path)),
    ).toBeTruthy();
  },
);
