// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  getDefaultNormalizer,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeAll, beforeEach, test, vi } from "vitest";

import {
  instanceFeatures,
  queryClientWithInstance,
} from "@/lib/api/instance/instance-fixture";
import { type Profile, profileQueryKey } from "@/lib/api/user/useProfile";

import deMessages from "../../messages/de/common.json";
import enMessages from "../../messages/en/common.json";
import esMessages from "../../messages/es/common.json";
import frMessages from "../../messages/fr/common.json";
import itMessages from "../../messages/it/common.json";
import ptMessages from "../../messages/pt/common.json";
import Security from "./Security";

// The boundary is better-auth's client: the session, the linked sign-in methods and the two-factor
// calls. The sections with their own tests stay out.
const { authClient } = vi.hoisted(() => ({
  authClient: {
    listAccounts: vi.fn(),
    twoFactor: { disable: vi.fn(), enable: vi.fn() },
    useSession: vi.fn(),
  },
}));

vi.mock("@/lib/auth/client", () => ({ authClient }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("./Security/MobilePairing", () => ({ default: () => null }));
vi.mock("./Security/Passkeys", () => ({ default: () => null }));

const GOOGLE = { id: "a1", providerId: "google" };
const PASSWORD = { id: "a2", providerId: "credential" };

beforeAll(() => {
  // DrawerDialog picks a dialog on wide screens.
  window.matchMedia ??= (query: string) =>
    ({
      addEventListener() {},
      matches: true,
      media: query,
      removeEventListener() {},
    }) as unknown as MediaQueryList;
});

beforeEach(() => signedIn({ twoFactorEnabled: false }));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function signedIn({ twoFactorEnabled }: { twoFactorEnabled: boolean }) {
  authClient.useSession.mockReturnValue({
    data: { user: { email: "me@example.test", id: "user-1", twoFactorEnabled } },
  });
}

function renderSecurity({
  demo = false,
  locale = "en",
  messages = enMessages,
  passwordSignIn = true,
}: {
  demo?: boolean;
  locale?: string;
  messages?: object;
  passwordSignIn?: boolean;
} = {}) {
  const client = queryClientWithInstance(instanceFeatures({ passwordSignIn }));
  client.setQueryData<Profile>(profileQueryKey, {
    demo,
    emailAddress: "me@example.test",
    firstName: "Test",
    lastName: null,
    mfaEnabled: false,
  });
  render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider
        locale={locale}
        messages={messages as typeof enMessages}
      >
        <Security />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

const button = (name: string) => screen.queryByRole("button", { name });
const turnOn = () => button(enMessages["enable-2fa"]);
const passwordFields = () =>
  document.querySelectorAll('input[type="password"]').length;
const reasons = () =>
  [
    /this account doesn't have one yet/,
    /this server doesn't use passwords/,
    /The demo account is read-only/,
  ].map((text) => screen.queryByText(text) !== null);

const locales = [
  { locale: "en", messages: enMessages },
  { locale: "pt", messages: ptMessages },
  { locale: "es", messages: esMessages },
  { locale: "it", messages: itMessages },
  { locale: "fr", messages: frMessages },
  { locale: "de", messages: deMessages },
];

for (const { locale, messages } of locales) {
  test(`an account without a password is told how to set one, by the sign-in page's own labels (${locale})`, async () => {
    authClient.listAccounts.mockResolvedValue({ data: [GOOGLE], error: null });
    renderSecurity({ locale, messages });

    const reason = await screen.findByText(
      (text) =>
        text.includes(messages["sign-in-steps"].continue) &&
        text.includes(messages["forgot-pw"]),
      // The French label holds a narrow no-break space, which collapsing would replace.
      { normalizer: getDefaultNormalizer({ collapseWhitespace: false }) },
    );
    assert.doesNotMatch(reason.textContent ?? "", /[{}]/);
    assert.equal(button(messages["enable-2fa"]), null);
    assert.equal(passwordFields(), 0);
  });
}

test("on a server that takes no passwords, it is told so instead", async () => {
  authClient.listAccounts.mockResolvedValue({ data: [GOOGLE], error: null });
  renderSecurity({ passwordSignIn: false });

  await waitFor(() => assert.deepEqual(reasons(), [false, true, false]));
  assert.equal(turnOn(), null);
  assert.equal(passwordFields(), 0);
});

test("the demo account is told it is read-only, whatever its sign-in methods", async () => {
  authClient.listAccounts.mockResolvedValue({ data: [PASSWORD], error: null });
  renderSecurity({ demo: true });

  await waitFor(() => assert.deepEqual(reasons(), [false, false, true]));
  assert.equal(turnOn(), null);
});

test("an account with a password as well as Google turns it on with that password", async () => {
  authClient.listAccounts.mockResolvedValue({
    data: [GOOGLE, PASSWORD],
    error: null,
  });
  authClient.twoFactor.enable.mockResolvedValue({ data: null, error: {} });
  const user = userEvent.setup();
  renderSecurity();
  await waitFor(() => assert.equal(authClient.listAccounts.mock.calls.length, 1));

  await user.click(turnOn()!);
  const dialog = await screen.findByRole("dialog");
  await user.type(
    dialog.querySelector<HTMLInputElement>('input[type="password"]')!,
    "account-password",
  );
  await user.click(screen.getByRole("button", { name: enMessages.submit }));

  await waitFor(() =>
    assert.deepEqual(authClient.twoFactor.enable.mock.calls, [
      [{ password: "account-password" }],
    ]),
  );
  assert.deepEqual(reasons(), [false, false, false]);
});

const unknown = {
  "the server answers with an error": () =>
    Promise.resolve({ data: null, error: { status: 500 } }),
  "the request fails": () => Promise.reject(new TypeError("Failed to fetch")),
  "the answer has not arrived": () => new Promise(() => {}),
};

for (const [when, answer] of Object.entries(unknown)) {
  test(`the button stays when ${when}`, async () => {
    authClient.listAccounts.mockImplementation(answer);
    renderSecurity();
    await waitFor(() =>
      assert.equal(authClient.listAccounts.mock.calls.length, 1),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));

    assert.ok(turnOn());
    assert.deepEqual(reasons(), [false, false, false]);
  });
}

for (const passwordSignIn of [true, false]) {
  test(`an account without a password that has two-factor on keeps the way to turn it off (password sign-in ${passwordSignIn ? "on" : "off"})`, async () => {
    signedIn({ twoFactorEnabled: true });
    authClient.listAccounts.mockResolvedValue({ data: [GOOGLE], error: null });
    const user = userEvent.setup();
    renderSecurity({ passwordSignIn });
    // The change-password section goes once the answer is in.
    await waitFor(() => assert.equal(passwordFields(), 0));

    await user.click(button(enMessages["disable-2fa"])!);
    const dialog = await screen.findByRole("dialog");
    assert.ok(dialog.querySelector('input[type="password"]'));
    assert.deepEqual(reasons(), [false, false, false]);
  });
}
