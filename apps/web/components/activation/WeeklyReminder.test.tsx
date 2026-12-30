// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, test, vi } from "vitest";

import home from "../../messages/en/home.json";
import { WeeklyReminder } from "./WeeklyReminder";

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
function mount() {
  get.mockResolvedValue({ data: initial });
  render(
    <NextIntlClientProvider locale="en" messages={home}>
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
