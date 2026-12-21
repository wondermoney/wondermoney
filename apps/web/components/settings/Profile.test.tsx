// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import messages from "../../messages/en/common.json";
import Profile from "./Profile";

const state = vi.hoisted(() => ({ email: "old@example.test" }));
vi.mock("@/lib/auth/user-context", () => ({
  useUser: () => ({ id: "profile" }),
}));
vi.mock("@/lib/api/user/useUserData", () => ({
  default: () => ({ data: { emailAddress: state.email } }),
}));

afterEach(cleanup);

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
