// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import enMessages from "../../messages/en/common.json";
import ReconnectVerificationForm from "./ReconnectVerificationForm";

const auth = vi.hoisted(() => ({ sendVerificationEmail: vi.fn() }));
vi.mock("@/lib/auth/client", () => ({ authClient: auth }));
vi.mock("@/lib/auth/user-context", () => ({ useUser: () => null }));

afterEach(() => {
  cleanup();
  auth.sendVerificationEmail.mockReset();
});

test("resending while signed out carries the original destination through verification", async () => {
  auth.sendVerificationEmail.mockResolvedValue({ data: { status: true }, error: null });
  const user = userEvent.setup();
  render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <ReconnectVerificationForm locale="en" next="/en/settings?tab=connections" />
    </NextIntlClientProvider>,
  );

  await user.type(screen.getByRole("textbox", { name: /email/i }), "returning@example.test");
  await user.click(screen.getByRole("button", { name: enMessages.emailVerification.resend }));

  assert.match((await screen.findByRole("status")).textContent ?? "", /check your inbox/i);
  assert.deepEqual(auth.sendVerificationEmail.mock.calls, [[{
    callbackURL: `${window.location.origin}/en/auth/login?next=%2Fen%2Fsettings%3Ftab%3Dconnections`,
    email: "returning@example.test",
  }]]);
});
