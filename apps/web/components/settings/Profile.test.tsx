// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import messages from "../../messages/en/common.json";
import Profile from "./Profile";

const state = vi.hoisted(() => ({ email: "old@example.test", loadFailed: false, refetch: vi.fn() }));
vi.mock("@/lib/auth/user-context", () => ({
  useUser: () => ({ id: "profile" }),
}));
vi.mock("@/lib/api/user/useUserData", () => ({
  default: () => ({
    data: state.loadFailed ? undefined : { emailAddress: state.email },
    isError: state.loadFailed,
    refetch: state.refetch,
  }),
}));

afterEach(() => {
  cleanup();
  state.email = "old@example.test";
  state.loadFailed = false;
  state.refetch.mockReset();
});

test("shows the latest email after the profile query refreshes", () => {
  const profile = (
    <NextIntlClientProvider locale="en" messages={messages}>
      <Profile />
    </NextIntlClientProvider>
  );
  const view = render(profile);
  const email = screen.getByRole<HTMLInputElement>("textbox", { name: "Email address" });
  assert.equal(email.value, "old@example.test");
  state.email = "new@example.test";
  view.rerender(
    <NextIntlClientProvider locale="en" messages={messages}>
      <Profile />
    </NextIntlClientProvider>,
  );
  assert.equal(email.value, "new@example.test");
});

test("offers to retry the profile read when the email could not be loaded", async () => {
  state.loadFailed = true;
  render(<NextIntlClientProvider locale="en" messages={messages}><Profile /></NextIntlClientProvider>);

  assert.equal(Boolean(screen.queryByRole("textbox", { name: "Email address" })), false);
  await userEvent.click(screen.getByRole("button", { name: messages["try-again"] }));
  assert.equal(state.refetch.mock.calls.length, 1);
});
