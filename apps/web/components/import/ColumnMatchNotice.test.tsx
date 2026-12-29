// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import messages from "../../messages/en/common.json";
import ColumnMatchNotice, { type ColumnMatchProblem } from "./ColumnMatchNotice";

const auth = vi.hoisted(() => ({
  sendVerificationEmail: vi.fn(async () => ({ error: null })),
}));

vi.mock("@/lib/auth/client", () => ({ authClient: auth }));
vi.mock("@/lib/auth/user-context", () => ({
  useUser: () => ({ email: "ana@example.test" }),
}));

afterEach(cleanup);

function renderNotice(
  problem: ColumnMatchProblem,
  onRetry: () => Promise<ColumnMatchProblem | undefined> = async () => undefined,
) {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <ColumnMatchNotice
        problem={problem}
        isRetrying={false}
        onRetry={onRetry}
      />
    </NextIntlClientProvider>,
  );
}

const retryButton = () =>
  screen.queryByRole("button", { name: messages.emailVerification.retryColumns });

test("offers to send the confirmation link, switch to resend, and still match again once sent", async () => {
  renderNotice("email_verification_required");

  await userEvent.click(
    screen.getByRole("button", { name: messages.emailVerification.send }),
  );

  await screen.findByRole("status");
  assert.equal(auth.sendVerificationEmail.mock.calls.length, 1);
  assert.ok(
    screen.getByRole("button", { name: messages.emailVerification.resend }),
  );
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

test("a match that failed can be tried again", async () => {
  const onRetry = vi.fn(async () => undefined);
  renderNotice("match_failed", onRetry);

  assert.ok(screen.getByText(messages["import-columns-match-failed"]));
  await userEvent.click(retryButton()!);
  assert.equal(onRetry.mock.calls.length, 1);
});

test("a read that failed offers the read, not the match", async () => {
  const onRetry = vi.fn(async () => undefined);
  renderNotice("read_failed", onRetry);

  assert.ok(screen.getByText(messages["import-columns-read-failed"]));
  assert.equal(retryButton(), null);
  await userEvent.click(
    screen.getByRole("button", { name: messages["import-columns-read-again"] }),
  );
  assert.equal(onRetry.mock.calls.length, 1);
});
