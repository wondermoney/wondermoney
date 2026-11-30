// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, test, vi } from "vitest";

import {
  instanceFeatures,
  queryClientWithInstance,
} from "@/lib/api/instance/instance-fixture";

import enMessages from "../../messages/en/common.json";
import LoginForm from "./LoginForm";

const { api, authClient, sentry, toast } = vi.hoisted(() => ({
  api: { get: vi.fn(), post: vi.fn() },
  authClient: { signIn: { email: vi.fn(), social: vi.fn() } },
  sentry: { captureClientException: vi.fn(), captureClientMessage: vi.fn() },
  toast: { error: vi.fn(), success: vi.fn() },
}));

vi.mock("next/navigation", () => ({
  useParams: () => ({ locale: "en" }),
  useRouter: () => ({ push: () => {}, refresh: () => {}, replace: () => {} }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock("@/lib/auth/client", () => ({ authClient }));
vi.mock("@/lib/api/api", () => ({ default: api }));
vi.mock("@/lib/utils/sentry-enabled", () => ({ SENTRY_CLIENT_ENABLED: true }));
vi.mock("@/lib/utils/sentry-client", () => sentry);
vi.mock("sonner", () => ({ toast }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function renderLogin(
  features = instanceFeatures({ googleSignIn: true, demo: true }),
) {
  render(
    <QueryClientProvider client={queryClientWithInstance(features)}>
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <LoginForm />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

const continueButton = () =>
  screen.queryByRole("button", { name: enMessages["sign-in-steps"].continue });
const passwordField = () => screen.queryByLabelText(enMessages.password);
const googleButton = () =>
  screen.queryByRole("button", { name: enMessages.google });
const forgotLink = () =>
  screen.queryByRole("link", { name: enMessages["forgot-pw"] });

test("sign-in asks for the email first, with the other ways in beside it", () => {
  renderLogin();

  assert.ok(continueButton());
  assert.equal(passwordField() === null, true);
  assert.equal(forgotLink() === null, true);
  assert.ok(googleButton());
  assert.ok(screen.getByText(enMessages.demo["not-ready"]));
  assert.ok(screen.getByRole("button", { name: enMessages.demo["sign-in"] }));
});

test("an address that isn't one stays on the email step, without asking the server", async () => {
  renderLogin();

  // Passes the browser's own `type="email"` check, so it is the form's check that stops it.
  fireEvent.change(screen.getByLabelText(enMessages.email), {
    target: { value: "a@b" },
  });
  fireEvent.click(continueButton()!);

  assert.ok(await screen.findByText("Invalid email"));
  assert.equal(passwordField() === null, true);
  assert.ok(continueButton());
  assert.equal(authClient.signIn.email.mock.calls.length, 0);
});

test("the password step shows the email, Forgot your password and nothing else", async () => {
  renderLogin();

  fireEvent.change(screen.getByLabelText(enMessages.email), {
    target: { value: "a@example.com" },
  });
  fireEvent.click(continueButton()!);

  const password = await screen.findByLabelText(enMessages.password);
  // Which account the password is for, read with the field.
  const describedBy = password.getAttribute("aria-describedby") ?? "";
  assert.equal(
    describedBy
      .split(" ")
      .some((id) =>
        document.getElementById(id)?.textContent?.includes("a@example.com"),
      ),
    true,
  );
  assert.ok(forgotLink());
  assert.equal(googleButton() === null, true);
  // Hidden, not unmounted, so a `?demo=1` start already running keeps going.
  assert.equal(
    screen.getByText(enMessages.demo["not-ready"]).closest("[hidden]") !== null,
    true,
  );
  // The email stays in the form as the username a password manager saves with the password.
  const username = screen.getByLabelText(enMessages.email) as HTMLInputElement;
  assert.equal(username.value, "a@example.com");
  assert.equal(username.readOnly, true);
  assert.equal(username.autocomplete, "username webauthn");
  assert.equal(authClient.signIn.email.mock.calls.length, 0);
});

test("Use a different email goes back to the email step", async () => {
  renderLogin();

  fireEvent.change(screen.getByLabelText(enMessages.email), {
    target: { value: "a@example.com" },
  });
  fireEvent.click(continueButton()!);
  fireEvent.click(
    await screen.findByRole("button", {
      name: enMessages["sign-in-steps"]["change-email"],
    }),
  );

  assert.ok(continueButton());
  assert.equal(passwordField() === null, true);
  assert.equal(
    (screen.getByLabelText(enMessages.email) as HTMLInputElement).readOnly,
    false,
  );
});

test("a wrong email or password is told to the person and reported nowhere", async () => {
  // better-auth answers 401 INVALID_EMAIL_OR_PASSWORD; its client returns it, it does not throw.
  authClient.signIn.email.mockResolvedValue({
    data: null,
    error: { code: "INVALID_EMAIL_OR_PASSWORD", status: 401 },
  });
  renderLogin();

  fireEvent.change(screen.getByLabelText(enMessages.email), {
    target: { value: "a@example.com" },
  });
  fireEvent.click(continueButton()!);
  fireEvent.change(await screen.findByLabelText(enMessages.password), {
    target: { value: "not-the-password" },
  });
  fireEvent.click(screen.getByRole("button", { name: enMessages["log-in"] }));

  await waitFor(() =>
    assert.deepEqual(toast.error.mock.calls, [
      [enMessages["toast-login-error"]],
    ]),
  );
  assert.equal(authClient.signIn.email.mock.calls.length, 1);
  assert.equal(api.post.mock.calls.length, 0);
  assert.equal(sentry.captureClientException.mock.calls.length, 0);
  assert.equal(sentry.captureClientMessage.mock.calls.length, 0);
});
