// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import type { AiNotUsedReason } from "@/lib/api/errors";

import messages from "../../messages/en/common.json";
import ColumnMatchNotice from "./ColumnMatchNotice";

const auth = vi.hoisted(() => ({
  sendVerificationEmail: vi.fn(async () => ({ error: null })),
}));

vi.mock("@/lib/auth/client", () => ({ authClient: auth }));
vi.mock("@/lib/auth/user-context", () => ({
  useUser: () => ({ email: "ana@example.test" }),
}));

afterEach(cleanup);

function renderNotice(
  reason: string,
  onRetry: () => Promise<AiNotUsedReason | undefined> = async () => undefined,
) {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <ColumnMatchNotice
        reason={reason as AiNotUsedReason}
        isRetrying={false}
        onRetry={onRetry}
      />
    </NextIntlClientProvider>,
  );
}

const retryButton = () =>
  screen.queryByRole("button", { name: messages.emailVerification.retryColumns });

test("offers to resend the link, and still to match again once it was sent", async () => {
  renderNotice("email_verification_required");

  await userEvent.click(
    screen.getByRole("button", { name: messages.emailVerification.resend }),
  );

  await screen.findByRole("status");
  assert.equal(auth.sendVerificationEmail.mock.calls.length, 1);
  assert.ok(retryButton());
});

test("says so when a new try finds the email still unverified", async () => {
  renderNotice(
    "email_verification_required",
    async () => "email_verification_required",
  );

  await userEvent.click(retryButton()!);

  assert.ok(
    await screen.findByText(messages.emailVerification.notVerifiedYet),
  );
});

test("a used-up allowance says when it is back, with nothing to try again", () => {
  renderNotice("ai_allowance_exhausted");

  assert.ok(screen.getByTestId("ai-allowance-notice"));
  assert.equal(screen.queryByRole("button"), null);
});

test("shows nothing for a reason a newer server may send", () => {
  renderNotice("something_new");

  assert.equal(document.body.textContent, "");
});
