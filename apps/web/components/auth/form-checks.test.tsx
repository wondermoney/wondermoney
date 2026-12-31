// @vitest-environment jsdom
/** The password forms' own checks are in the reader's language. */
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, beforeAll, test, vi } from "vitest";

import deMessages from "../../messages/de/common.json";
import enMessages from "../../messages/en/common.json";
import esMessages from "../../messages/es/common.json";
import frMessages from "../../messages/fr/common.json";
import itMessages from "../../messages/it/common.json";
import ptMessages from "../../messages/pt/common.json";
import TwoFactorAuth from "../settings/Security/2FA";
import ChangePasswordForm from "../settings/Security/ChangePasswordForm";
import ForgotPasswordForm from "./ForgotPasswordForm";
import ResetPasswordForm from "./ResetPasswordForm";
import SignupForm from "./SignupForm";

const router = vi.hoisted(() => ({
  push: () => {},
  refresh: () => {},
  replace: () => {},
}));
vi.mock("next/navigation", () => ({
  useParams: () => ({ locale: "en" }),
  useSearchParams: () => new URLSearchParams("token=reset-token"),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
  useRouter: () => router,
}));
const session = vi.hoisted(() => ({ twoFactorEnabled: false }));
vi.mock("@/lib/auth/client", () => ({
  authClient: { useSession: () => ({ data: { user: session } }) },
}));
vi.mock("@/lib/auth/user-context", () => ({ useUser: () => null }));
vi.mock("posthog-js/react", () => ({
  usePostHog: () => ({ capture: () => {} }),
}));
vi.mock("react-google-recaptcha-v3", () => ({
  useGoogleReCaptcha: () => ({ executeRecaptcha: undefined }),
}));

beforeAll(() => {
  window.matchMedia ??= ((media: string) => ({
    addEventListener() {},
    matches: true,
    media,
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

const locales = [
  ["en", enMessages, "Use at least 8 characters."],
  ["pt", ptMessages, "Usa pelo menos 8 caracteres."],
  ["es", esMessages, "Usa al menos 8 caracteres."],
  ["it", itMessages, "Usa almeno 8 caratteri."],
  ["fr", frMessages, "Utilisez au moins 8 caractères."],
  ["de", deMessages, "Mindestens 8 Zeichen."],
] as const;

/** Fills the fields in order, submits, and answers what the form says under them. */
async function checksOf(
  form: ReactNode,
  locale: string,
  messages: object,
  values: string[],
) {
  const { container } = render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { enabled: false } } })
      }
    >
      <NextIntlClientProvider
        locale={locale}
        messages={messages as typeof enMessages}
      >
        {form}
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  const inputs = [...container.querySelectorAll("input")];
  values.forEach((value, index) =>
    fireEvent.change(inputs[index], { target: { value } }),
  );
  fireEvent.submit(container.querySelector("form")!);
  await waitFor(() =>
    assert.ok(container.querySelector("[id$=form-item-message]")),
  );
  return [...container.querySelectorAll("[id$=form-item-message]")].map(
    (message) => message.textContent,
  );
}

for (const [locale, messages, tooShort] of locales) {
  test(`forgot password names an invalid email in ${locale}`, async () => {
    assert.deepEqual(
      await checksOf(<ForgotPasswordForm />, locale, messages, ["ana@home"]),
      [messages["invalid-email"]],
    );
  });

  test(`sign-up names an invalid email and a short password in ${locale}`, async () => {
    assert.deepEqual(
      await checksOf(<SignupForm />, locale, messages, ["ana@home", "1234567"]),
      [messages["invalid-email"], tooShort],
    );
  });

  test(`reset password names short and different passwords in ${locale}`, async () => {
    assert.deepEqual(
      await checksOf(<ResetPasswordForm />, locale, messages, [
        "1234567",
        "1234567",
      ]),
      [tooShort, tooShort],
    );
    cleanup();
    assert.deepEqual(
      await checksOf(<ResetPasswordForm />, locale, messages, [
        "12345678",
        "12345679",
      ]),
      [messages["passwords-match-error"]],
    );
  });

  test(`change password names short and different passwords in ${locale}`, async () => {
    assert.deepEqual(
      await checksOf(<ChangePasswordForm />, locale, messages, [
        "12345678",
        "1234567",
        "1234567",
      ]),
      [tooShort, tooShort],
    );
    cleanup();
    assert.deepEqual(
      await checksOf(<ChangePasswordForm />, locale, messages, [
        "12345678",
        "12345678",
        "12345679",
      ]),
      [messages["passwords-match-error"]],
    );
  });
}

for (const [action, enabled] of [
  ["enable-2fa", false],
  ["disable-2fa", true],
] as const) {
  test(`${action} names a missing password in the reader's language`, async () => {
    session.twoFactorEnabled = enabled;
    render(
      <NextIntlClientProvider
        locale="pt"
        messages={ptMessages as unknown as typeof enMessages}
      >
        <TwoFactorAuth />
      </NextIntlClientProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: ptMessages[action] }));
    fireEvent.submit(document.querySelector("form")!);
    await screen.findByText(ptMessages["invalid-password"]);
  });
}

test("sign-up takes a password of eight characters", async () => {
  assert.deepEqual(
    await checksOf(<SignupForm />, "en", enMessages, ["ana@home", "12345678"]),
    [enMessages["invalid-email"]],
  );
  assert.equal(screen.queryByText("Use at least 8 characters."), null);
});
