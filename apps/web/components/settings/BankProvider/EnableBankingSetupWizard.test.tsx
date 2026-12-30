// @vitest-environment jsdom
import assert from "node:assert/strict";

import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { type ComponentProps, useState } from "react";
import { afterEach, beforeAll, beforeEach, describe, test, vi } from "vitest";

import type { EnableBankingCredentialResponse } from "@/lib/api/user/useEnableBankingCredential";

import enCommon from "../../../messages/en/common.json";
import EnableBankingSetupWizard, {
  ENABLE_BANKING_APPLICATIONS_URL,
  ENABLE_BANKING_SIGN_IN_URL,
} from "./EnableBankingSetupWizard";

type Mutate = (
  input: unknown,
  handlers: { onError?: (error: unknown) => void; onSuccess?: (data: unknown) => void },
) => void;

const SETUP = {
  applicationDescription: "Personal use: reads my own bank accounts into WonderMoney.",
  applicationName: "WonderMoney",
  privacyUrl: "https://docs.example.test/privacy",
  redirectUrl: "https://api.example.test/v1/banking/enable-banking/callback",
  termsUrl: "https://docs.example.test/terms",
};
const APPLICATION_ID = "3fa85f64-5717-4562-b3fc-2c963f66afa6";
const CERTIFICATE = {
  certificatePem: "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n",
  expiresAt: "2026-12-03T00:00:00.000Z",
};
const PENDING: EnableBankingCredentialResponse = {
  applicationId: null,
  lastValidatedAt: null,
  lastValidationError: null,
  pending: { expiresAt: "2026-12-03T00:00:00.000Z" },
  status: "pending",
};
/** A key waiting for its ID whose certificate the server hands out again. */
const PENDING_WITH_CERTIFICATE: EnableBankingCredentialResponse = {
  ...PENDING,
  pending: { certificatePem: CERTIFICATE.certificatePem, expiresAt: CERTIFICATE.expiresAt },
};

const h = vi.hoisted(() => ({
  activate: vi.fn<Mutate>(),
  track: vi.fn<(event: string, properties?: Record<string, unknown>) => void>(),
  create: vi.fn<Mutate>(),
  credential: null as EnableBankingCredentialResponse,
  session: { user: { id: "user-1", twoFactorEnabled: false } } as {
    session?: { createdAt: string };
    user: { email?: string; id: string; twoFactorEnabled: boolean };
  },
  signOut: vi.fn(async () => {}),
  accounts: [] as { accountKey: number }[],
  importAvailable: true,
  scope: "first",
  push: vi.fn<(href: string) => void>(),
  pasteDialog: null as null | { initialApplicationId?: string; isUpdate?: boolean; open?: boolean; onSaved?: () => void },
}));

vi.mock("@/lib/api/user/useEnableBankingCredential", () => ({
  default: () => ({ data: h.credential, isError: false, isSuccess: true }),
  useActivateEnableBankingCredential: () => ({
    isPending: false,
    mutate: h.activate,
    mutateAsync: (input: unknown) =>
      new Promise((resolve, reject) => h.activate(input, { onError: reject, onSuccess: resolve })),
  }),
  useCreateEnableBankingCertificate: () => ({ isPending: false, mutate: h.create }),
}));
vi.mock("@/lib/api/user/useProfile", () => ({ default: () => ({ isSuccess: true, data: { demo: false, reviewScope: h.scope } }) }));
vi.mock("@/lib/analytics/track", () => ({ track: h.track }));
vi.mock("@/lib/api/instance/useInstance", () => ({ useConfirmedFeature: () => true, useEnableBankingSetup: () => SETUP }));
vi.mock("@/lib/api/useRateLimitToast", () => ({ useRateLimitToast: () => () => false }));
vi.mock("@/i18n/navigation", () => ({ useRouter: () => ({ push: h.push }) }));
vi.mock("@/lib/api/account/useAccounts", () => ({ default: () => ({ data: { accounts: h.accounts }, isSuccess: true }) }));
vi.mock("@/lib/account/account-access", () => ({ writableAccounts: (accounts: unknown[]) => accounts }));
vi.mock("@/components/account/StatementImportFlow", () => ({
  default: () => <div data-testid="statement-import" />,
  useStatementImportAvailable: () => h.importAvailable,
}));
vi.mock("@/lib/account/useOpenCreatedAccount", () => ({ useOpenCreatedAccount: () => vi.fn() }));
vi.mock("@/components/account/AccountCreateOfflineModal", () => ({
  default: ({ closeModal, onSuccess }: { closeModal: () => void; onSuccess?: (account: { accountKey: number }) => void }) => (
    <div data-testid="manual-account-form">
      <button onClick={closeModal}>Cancel manual account</button>
      <button onClick={() => onSuccess?.({ accountKey: 12 })}>Create manual account</button>
    </div>
  ),
}));
vi.mock("@/lib/auth/client", () => ({ authClient: { signOut: h.signOut, useSession: () => ({ data: h.session }) } }));
vi.mock("./EnableBankingKeySetupDialog", () => ({
  default: (props: { initialApplicationId?: string; isUpdate?: boolean; open?: boolean; onSaved?: () => void }) => {
    h.pasteDialog = props;
    return props.open ? <div data-testid="paste-key-form" /> : null;
  },
}));

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  window.matchMedia ??= ((query: string) => ({
    addEventListener: () => {},
    addListener: () => {},
    dispatchEvent: () => false,
    matches: query.includes("min-width"),
    media: query,
    onchange: null,
    removeEventListener: () => {},
    removeListener: () => {},
  })) as typeof window.matchMedia;
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
});

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  h.activate.mockReset();
  h.create.mockReset();
  h.credential = null;
  h.session = { user: { id: "user-1", twoFactorEnabled: false } };
  h.signOut.mockClear();
  h.track.mockReset();
  h.pasteDialog = null;
  h.accounts = [];
  h.importAvailable = true;
  vi.restoreAllMocks();
  h.scope = "first";
  h.push.mockReset();
});

const STORAGE_KEY = "wm:enable-banking-setup:step:user-1";

/** The server keeps the new key as its pending one, which the credential then reports. */
const createsTheCertificate: Mutate = (_input, { onSuccess }) => {
  h.credential = { ...PENDING, pending: { expiresAt: CERTIFICATE.expiresAt } };
  onSuccess?.(CERTIFICATE);
};
const apiError = (code: string) => ({
  response: { data: { code, message: "English server text" }, status: 400 },
});

/** A caller as the entry points are: a button that opens the wizard, and the bank list after it. */
function Host({ onChooseBank, onChooseManual }: { onChooseBank: () => void; onChooseManual?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open wizard
      </button>
      <EnableBankingSetupWizard entry="add_account" open={open} onOpenChange={setOpen} onChooseBank={onChooseBank} onChooseManual={onChooseManual} />
    </>
  );
}

async function openWizard(onChooseBank = vi.fn(), onChooseManual?: () => void) {
  // With fake timers (the automatic retries), user-event waits on them too.
  const user = userEvent.setup(vi.isFakeTimers() ? { advanceTimers: vi.advanceTimersByTime } : {});
  render(
    <NextIntlClientProvider locale="en" messages={enCommon} timeZone="UTC">
      <Host onChooseBank={onChooseBank} onChooseManual={onChooseManual} />
    </NextIntlClientProvider>,
  );
  await user.click(screen.getByRole("button", { name: "Open wizard" }));
  return { onChooseBank, user };
}

const heading = (name: string) => screen.getByRole("heading", { name });
const next = () => screen.getByRole("button", { name: "Next" });
/** What is not the step itself waits behind one button. */
const openOptions = (user: { click: (element: Element) => Promise<void> }) =>
  user.click(screen.getByRole("button", { name: "Other options" }));

test("step 1 opens Enable Banking's sign-in page in a new tab and links the guide", async () => {
  await openWizard();

  heading("Sign in to Enable Banking");
  // One line of why the person signs up with a third party at all.
  assert.ok(screen.getByText(/Banks only share data with registered apps/));
  assert.ok(screen.getByText("Step 1 of 4"));
  const signIn = screen.getByRole("link", { name: "Open Enable Banking" });
  assert.equal(signIn.getAttribute("href"), ENABLE_BANKING_SIGN_IN_URL);
  assert.equal(signIn.getAttribute("target"), "_blank");
  const guide = screen.getByRole("link", { name: "Step-by-step guide" });
  assert.match(guide.getAttribute("href") ?? "", /\/en\/docs\/start-here\/connect-first-bank-account$/);
});

test("the filled button is the one to press next: Enable Banking first, then Next", async () => {
  const { user } = await openWizard();
  const filled = (element: Element) => element.className.split(/\s+/).includes("bg-primary");
  const link = screen.getByRole("link", { name: "Open Enable Banking" });
  link.addEventListener("click", (event) => event.preventDefault());
  assert.deepEqual([filled(link), filled(next())], [true, false]);
  await user.click(link);
  assert.deepEqual([filled(screen.getByRole("link", { name: "Open Enable Banking" })), filled(next())], [false, true]);
});

test("step 2 lists this server's values to copy, warns about Production, and needs a certificate to go on", async () => {
  h.create.mockImplementation(createsTheCertificate);
  const { user } = await openWizard();
  // user-event puts its own clipboard in place on setup.
  const writeText = vi.spyOn(navigator.clipboard, "writeText");
  await user.click(next());

  heading("Create the application");
  assert.ok(screen.getByText("Environment: Production"));
  assert.ok(screen.getByText(/never reaches a real bank/));
  for (const value of Object.values(SETUP)) assert.ok(screen.getByDisplayValue(value));
  await user.click(screen.getByRole("button", { name: "Copy Allowed redirect URLs" }));
  assert.deepEqual(writeText.mock.calls.at(-1), [SETUP.redirectUrl]);
  await user.click(screen.getByRole("button", { name: "Copy Privacy URL of the application" }));
  assert.deepEqual(writeText.mock.calls.at(-1), [SETUP.privacyUrl]);

  assert.equal((next() as HTMLButtonElement).disabled, true);
  await user.click(screen.getByRole("button", { name: "Create certificate" }));
  assert.deepEqual(h.create.mock.calls[0]?.[0], {});
  assert.ok(screen.getByRole("button", { name: "Download certificate" }));
  await user.click(screen.getByRole("button", { name: "Copy certificate" }));
  assert.deepEqual(writeText.mock.calls.at(-1), [CERTIFICATE.certificatePem]);
  assert.equal((next() as HTMLButtonElement).disabled, false);
});

test("step 2 asks for the authenticator code when two-factor is on, and sends it", async () => {
  h.session = { user: { id: "user-1", twoFactorEnabled: true } };
  window.localStorage.setItem(STORAGE_KEY, "create_application");
  const { user } = await openWizard();

  await user.type(screen.getByLabelText("Authenticator code"), "123456");
  await user.click(screen.getByRole("button", { name: "Create certificate" }));
  assert.deepEqual(h.create.mock.calls[0]?.[0], { totpCode: "123456" });
});

test("a certificate error is explained on step 2, and a code it asks for gets its field", async () => {
  h.create.mockImplementation((_input, { onError }) => onError?.(apiError("totp_required")));
  window.localStorage.setItem(STORAGE_KEY, "create_application");
  const { user } = await openWizard();

  assert.equal(screen.queryByLabelText("Authenticator code"), null);
  await user.click(screen.getByRole("button", { name: "Create certificate" }));
  assert.ok(screen.getByText("Enter your authenticator code to continue."));
  assert.ok(screen.getByLabelText("Authenticator code"));
});

test("step 3 says which activation button to press and which to skip", async () => {
  h.credential = PENDING;
  window.localStorage.setItem(STORAGE_KEY, "activate");
  const { user } = await openWizard();

  heading("Activate the application");
  assert.ok(screen.getByText(/choose “Activate by linking accounts”/));
  assert.ok(screen.getByText(/Not “Request activation”/));
  assert.ok(screen.getByText(/for businesses/));
  await user.click(screen.getByRole("button", { name: "Back" }));
  heading("Create the application");
});

test("each step, with Next and with Back, starts from its title", async () => {
  h.credential = PENDING;
  const { user } = await openWizard();
  heading("Create the application");
  const back = () => screen.getByRole("button", { name: "Back" });

  for (const [press, title] of [
    [next, "Activate the application"],
    [next, "Paste the application ID"],
    [back, "Activate the application"],
    [back, "Create the application"],
    [back, "Sign in to Enable Banking"],
  ] as const) {
    await user.click(press());
    assert.ok(document.activeElement === heading(title), `focus on "${title}"`);
  }
});

test("steps 4 and 5: a pasted application ID is checked at once, then on to choosing the bank", async () => {
  h.credential = PENDING;
  h.activate.mockImplementation((_input, { onSuccess }) => onSuccess?.({}));
  const { onChooseBank, user } = await openWizard();
  heading("Create the application");
  await user.click(next());
  await user.click(next());

  heading("Paste the application ID");
  await user.click(screen.getByLabelText("Application ID"));
  await user.paste(`  ${APPLICATION_ID}\n`);
  await waitFor(() => assert.equal(h.activate.mock.calls.length, 1));
  assert.deepEqual(h.activate.mock.calls[0]?.[0], { applicationId: APPLICATION_ID });

  heading("Bank sync is ready");
  assert.equal(window.localStorage.getItem(STORAGE_KEY), null);
  await user.click(screen.getByRole("button", { name: "Choose your bank" }));
  assert.equal(onChooseBank.mock.calls.length, 1);
  assert.equal(screen.queryByRole("dialog"), null);
});

test("a typed application ID is checked with Activate", async () => {
  h.credential = PENDING;
  window.localStorage.setItem(STORAGE_KEY, "application_id");
  const { user } = await openWizard();

  const activate = screen.getByRole("button", { name: "Activate" });
  assert.equal((activate as HTMLButtonElement).disabled, true);
  await user.type(screen.getByLabelText("Application ID"), APPLICATION_ID);
  await user.click(activate);
  assert.deepEqual(h.activate.mock.calls[0]?.[0], { applicationId: APPLICATION_ID });
});

test.each([
  ["enable_banking_application_sandbox", /Sandbox application/, "Go to step 2: Create the application", "Create the application"],
  ["enable_banking_pending_credential_missing", /expired or was replaced/, "Go to step 2: Create the application", "Create the application"],
  ["enable_banking_application_not_activated", /isn't activated yet/, "Go to step 3: Activate the application", "Activate the application"],
])("%s is explained and points to the step to revisit", async (code, message, revisit, revisitHeading) => {
  h.credential = PENDING;
  h.activate.mockImplementation((_input, { onError }) => onError?.(apiError(code)));
  window.localStorage.setItem(STORAGE_KEY, "application_id");
  const { user } = await openWizard();

  await user.type(screen.getByLabelText("Application ID"), APPLICATION_ID);
  await user.click(screen.getByRole("button", { name: "Activate" }));

  assert.match(screen.getByRole("alert").textContent ?? "", message);
  assert.equal(screen.queryByText("English server text"), null);
  assert.equal(screen.getByLabelText("Application ID").getAttribute("aria-invalid"), null);
  await user.click(screen.getByRole("button", { name: revisit }));
  heading(revisitHeading);
  assert.equal(screen.queryByRole("alert"), null);
});

test("an unknown application stays on the application-ID step, keeps the ID, and lists what to check", async () => {
  h.credential = PENDING_WITH_CERTIFICATE;
  h.activate.mockImplementation((_input, { onError }) => onError?.(apiError("enable_banking_application_not_found")));
  window.localStorage.setItem(STORAGE_KEY, "application_id");
  const { user } = await openWizard();
  const writeText = vi.spyOn(navigator.clipboard, "writeText");

  await user.type(screen.getByLabelText("Application ID"), APPLICATION_ID);
  await user.click(screen.getByRole("button", { name: "Activate" }));

  heading("Paste the application ID");
  assert.match(screen.getByRole("alert").textContent ?? "", /doesn't recognise this application ID/);
  assert.equal((screen.getByLabelText("Application ID") as HTMLInputElement).value, APPLICATION_ID);
  assert.ok(screen.getByText(/copied from the right application/));
  assert.ok(screen.getByText(/the one from this setup\. You can download it again below/));
  assert.ok(screen.getByText(/Production application/));
  assert.ok(screen.getByText(/clock is right/));
  // The certificate to check against is right there, the same one, and nothing leads to a new one.
  assert.ok(screen.getByRole("button", { name: "Download the certificate again" }));
  await user.click(screen.getByRole("button", { name: "Copy certificate" }));
  assert.deepEqual(writeText.mock.calls.at(-1), [CERTIFICATE.certificatePem]);
  assert.equal(screen.queryByRole("button", { name: /^Go to step/ }), null);
  assert.equal(screen.queryByRole("button", { name: /new certificate/ }), null);
});

test("an unknown application offers the form for the .pem key Enable Banking may have downloaded", async () => {
  h.credential = PENDING_WITH_CERTIFICATE;
  h.activate.mockImplementation((_input, { onError }) => onError?.(apiError("enable_banking_application_not_found")));
  window.localStorage.setItem(STORAGE_KEY, "application_id");
  const { user } = await openWizard();
  assert.equal(screen.queryByRole("button", { name: "I already have a key" }), null);

  await user.type(screen.getByLabelText("Application ID"), APPLICATION_ID);
  await user.click(screen.getByRole("button", { name: "Activate" }));

  assert.ok(screen.getByText(/downloaded a \.pem file/));
  await user.click(screen.getByRole("button", { name: "I already have a key" }));
  assert.ok(screen.getByTestId("paste-key-form"));
  assert.equal(h.pasteDialog?.initialApplicationId, APPLICATION_ID);
});

test("an unknown application with a key the server keeps no certificate for offers no download", async () => {
  h.credential = PENDING;
  h.activate.mockImplementation((_input, { onError }) => onError?.(apiError("enable_banking_application_not_found")));
  window.localStorage.setItem(STORAGE_KEY, "application_id");
  const { user } = await openWizard();

  await user.type(screen.getByLabelText("Application ID"), APPLICATION_ID);
  await user.click(screen.getByRole("button", { name: "Activate" }));

  assert.ok(screen.getByText(/the one from this setup/));
  assert.equal(screen.queryByText(/download it again/i), null);
  assert.equal(screen.queryByRole("button", { name: /Download/ }), null);
});

test("a certificate in the ID field stays out of the field and the request, then the corrected ID can be retried", async () => {
  h.credential = PENDING_WITH_CERTIFICATE;
  window.localStorage.setItem(STORAGE_KEY, "application_id");
  h.activate
    .mockImplementationOnce((_input, { onError }) => onError?.(apiError("enable_banking_application_not_found")))
    .mockImplementationOnce((_input, { onSuccess }) => onSuccess?.({}));
  const { user } = await openWizard();
  const field = screen.getByLabelText("Application ID") as HTMLInputElement;
  await user.click(field);
  await user.paste(CERTIFICATE.certificatePem);
  assert.match(screen.getByRole("alert").textContent ?? "", /key or certificate/);
  assert.equal(field.value, "");
  assert.equal(h.activate.mock.calls.length, 0);

  await user.paste(APPLICATION_ID);
  assert.equal(field.value, APPLICATION_ID);
  assert.ok(screen.getByRole("button", { name: "Import a bank statement instead" }));
  assert.equal(screen.queryByText("Paste an existing key"), null);
  await user.click(screen.getByRole("button", { name: "Try again" }));
  assert.deepEqual(h.activate.mock.calls[1]?.[0], { applicationId: APPLICATION_ID });
  heading("Bank sync is ready");
  assert.equal(h.create.mock.calls.length, 0);
  assert.deepEqual(h.track.mock.calls, [
    ["bank_key_setup_started", { entry: "add_account" }],
    ["bank_key_setup_step_viewed", { step: "application_id" }],
    ["bank_key_setup_step_viewed", { step: "done" }],
  ]);
});

test("an outage leaves the ID valid and the first actionable error still offers manual entry", async () => {
  h.credential = PENDING_WITH_CERTIFICATE;
  h.importAvailable = false;
  window.localStorage.setItem(STORAGE_KEY, "application_id");
  h.activate
    .mockImplementationOnce((_input, { onError }) => onError?.({ response: { status: 502 } }))
    .mockImplementationOnce((_input, { onError }) => onError?.(apiError("enable_banking_application_not_found")));
  const { user } = await openWizard();
  await user.click(screen.getByLabelText("Application ID"));
  await user.paste(APPLICATION_ID);
  assert.match(screen.getByRole("alert").textContent ?? "", /couldn't be reached/);
  assert.equal(screen.getByLabelText("Application ID").getAttribute("aria-invalid"), null);
  await user.click(screen.getByRole("button", { name: "Try again" }));
  assert.match(screen.getByRole("alert").textContent ?? "", /doesn't recognise/);
  assert.equal(screen.queryByRole("button", { name: /Import/ }), null);
  await user.click(screen.getByRole("button", { name: "Add an account manually instead" }));
  screen.getByTestId("manual-account-form");
  assert.equal(h.create.mock.calls.length, 0);
});

test("only visible recovery guidance counts, once per refusal, with bounded manual choices", async () => {
  const observations: ((visible: boolean) => void)[] = [];
  vi.stubGlobal("IntersectionObserver", class {
    constructor(private callback: (entries: unknown[]) => void) {}
    observe() {
      observations.push((visible) => this.callback([{ isIntersecting: visible, intersectionRatio: Number(visible) }]));
    }
    disconnect() {}
  });
  const help = () => h.track.mock.calls.filter(([name]) => name === "in_app_nudge_interacted").map(([, props]) => props);
  const shown = { action: "shown", nudge: "bank_setup_help" };
  h.credential = PENDING_WITH_CERTIFICATE;
  h.accounts = [{ accountKey: 10 }];
  window.localStorage.setItem(STORAGE_KEY, "application_id");
  for (const code of ["enable_banking_application_not_activated", "enable_banking_application_not_found", "enable_banking_credential_refused"]) {
    h.activate.mockImplementationOnce((_input, { onError }) => onError?.(apiError(code)));
  }
  const { user } = await openWizard();
  await user.type(screen.getByLabelText("Application ID"), APPLICATION_ID);
  const submit = () => user.click(screen.getByRole("button", { name: /^(Activate|Try again)$/ }));
  await submit();
  assert.equal(observations.length, 0);
  await submit();
  observations.at(-1)!(false);
  assert.deepEqual(help(), []);
  observations.at(-1)!(true);
  observations.at(-1)!(true);
  assert.deepEqual(help(), [shown]);
  await submit();
  observations.at(-1)!(true);
  await user.click(screen.getByRole("button", { name: "Import a bank statement instead" }));
  observations.at(-1)!(true);
  assert.deepEqual(help(), [
    shown, { ...shown, action: "clicked", choice: "retry" },
    shown, { ...shown, action: "clicked", choice: "import" },
  ]);
});

test.each(["in another household", "after 30 minutes"])("visible guidance cannot credit a retry %s", async (boundary) => {
  vi.stubGlobal("IntersectionObserver", class {
    constructor(private callback: (entries: unknown[]) => void) {}
    observe() { this.callback([{ isIntersecting: true, intersectionRatio: 1 }]); }
    disconnect() {}
  });
  h.credential = PENDING_WITH_CERTIFICATE;
  window.localStorage.setItem(STORAGE_KEY, "application_id");
  h.activate.mockImplementationOnce((_input, { onError }) => onError?.(apiError("enable_banking_application_not_found")));
  const { user } = await openWizard();
  const field = screen.getByLabelText("Application ID");
  await user.type(field, APPLICATION_ID);
  await user.click(screen.getByRole("button", { name: "Activate" }));
  if (boundary === "in another household") h.scope = "second";
  else vi.spyOn(Date, "now").mockReturnValue(Date.now() + 30 * 60_000);
  await user.type(field, " ");
  await user.click(screen.getByRole("button", { name: "Try again" }));
  assert.equal(h.activate.mock.calls.length, 2);
  assert.deepEqual(h.track.mock.calls.filter(([name]) => name === "in_app_nudge_interacted"), [
    ["in_app_nudge_interacted", { action: "shown", nudge: "bank_setup_help" }],
  ]);
});

test("two manual key failures offer an import even when they land on different steps", async () => {
  h.credential = PENDING_WITH_CERTIFICATE;
  h.accounts = [{ accountKey: 10 }];
  window.localStorage.setItem(STORAGE_KEY, "application_id");
  for (const code of ["enable_banking_application_not_activated", "enable_banking_application_not_found", "enable_banking_credential_refused"]) {
    h.activate.mockImplementationOnce((_input, { onError }) => onError?.(apiError(code)));
  }
  const { user } = await openWizard();
  const submit = () => user.click(screen.getByRole("button", { name: /^(Activate|Try again)$/ }));
  await user.type(screen.getByLabelText("Application ID"), APPLICATION_ID);
  await submit();
  await submit();
  assert.equal(screen.queryByText("Paste an existing key"), null);
  await submit();
  heading("Activate the application");
  assert.match(screen.getByRole("status").textContent ?? "", /Sandbox/);
  await user.click(screen.getByRole("button", { name: "Import a bank statement instead" }));
  screen.getByTestId("statement-import");
});

test("after two unknown IDs, pasting a key is available even without storage", async () => {
  h.credential = PENDING_WITH_CERTIFICATE;
  h.importAvailable = false;
  window.localStorage.setItem(STORAGE_KEY, "application_id");
  h.activate.mockImplementation((_input, { onError }) => onError?.(apiError("enable_banking_application_not_found")));
  const { user } = await openWizard();
  await user.type(screen.getByLabelText("Application ID"), APPLICATION_ID);
  await user.click(screen.getByRole("button", { name: "Activate" }));
  await user.click(screen.getByRole("button", { name: "Try again" }));
  assert.equal(screen.queryByRole("button", { name: /Import/ }), null);
  await user.click(screen.getByRole("button", { name: "Paste an existing key" }));
  screen.getByTestId("paste-key-form");
});

test("a refusal moves to the activate step with its usual causes, and the ID is kept for the retry", async () => {
  h.credential = PENDING_WITH_CERTIFICATE;
  h.activate.mockImplementation((_input, { onError }) => onError?.(apiError("enable_banking_credential_refused")));
  window.localStorage.setItem(STORAGE_KEY, "application_id");
  const { user } = await openWizard();

  await user.type(screen.getByLabelText("Application ID"), APPLICATION_ID);
  await user.click(screen.getByRole("button", { name: "Activate" }));

  heading("Activate the application");
  const alert = screen.getByRole("alert");
  assert.match(alert.textContent ?? "", /refused this application/);
  // Above the step's own instructions: the step opens at its top, and this is why they are here.
  assert.ok(
    alert.compareDocumentPosition(screen.getByRole("link", { name: "Open Control Panel" })) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  );
  assert.match(alert.textContent ?? "", /isn't finished/);
  assert.match(alert.textContent ?? "", /"Request activation" was chosen/);
  assert.match(alert.textContent ?? "", /still in progress at the bank/);
  assert.equal(screen.queryByText("English server text"), null);
  assert.equal(screen.queryByRole("button", { name: /^Go to step/ }), null);
  assert.equal(window.localStorage.getItem(STORAGE_KEY), "activate");

  await user.click(screen.getByRole("button", { name: "Review ID" }));
  heading("Paste the application ID");
  assert.equal((screen.getByLabelText("Application ID") as HTMLInputElement).value, APPLICATION_ID);
  assert.equal(screen.queryByRole("alert"), null);
});

describe("a refusal of a key created minutes ago (#1591)", () => {
  const NOW = new Date("2026-12-18T10:00:00.000Z");
  const createdAgo = (ms: number): EnableBankingCredentialResponse => ({
    ...PENDING_WITH_CERTIFICATE,
    pending: { certificatePem: CERTIFICATE.certificatePem, createdAt: new Date(NOW.getTime() - ms).toISOString(), expiresAt: CERTIFICATE.expiresAt },
  });
  const MINUTE = 60_000;
  const refuses: Mutate = (_input, { onError }) => onError?.(apiError("enable_banking_credential_refused"));
  const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  const activateTyped = async (user: Awaited<ReturnType<typeof openWizard>>["user"]) => {
    await user.type(screen.getByLabelText("Application ID"), APPLICATION_ID);
    await user.click(screen.getByRole("button", { name: "Activate" }));
  };

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(NOW);
    window.localStorage.setItem(STORAGE_KEY, "application_id");
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test("is retried on its own every 30 seconds, and lands on the success step once accepted", async () => {
    h.credential = createdAgo(2 * MINUTE);
    h.activate.mockImplementation((input, handlers) => (h.activate.mock.calls.length < 4 ? refuses(input, handlers) : handlers.onSuccess?.({})));
    const { user } = await openWizard();

    await activateTyped(user);
    // Still on the application-ID step, saying it is trying again, with no refusal shown yet.
    heading("Paste the application ID");
    assert.match(screen.getByRole("status").textContent ?? "", /still setting up your application\. Trying again/);
    assert.equal(screen.queryByRole("alert"), null);
    assert.equal(h.activate.mock.calls.length, 1);

    await wait(29_000);
    assert.equal(h.activate.mock.calls.length, 1);
    await wait(1_000);
    // The same ID again, marked as a retry nobody pressed.
    assert.deepEqual(h.activate.mock.calls[1]?.[0], { applicationId: APPLICATION_ID, automatic: true });
    await wait(30_000);
    assert.equal(h.activate.mock.calls.length, 3);
    await wait(30_000);
    assert.equal(h.activate.mock.calls.length, 4);
    await waitFor(() => heading("Bank sync is ready"));
  });

  test("still refused after 5 minutes, shows the refusal and its causes on the activate step", async () => {
    h.credential = createdAgo(29 * MINUTE);
    h.activate.mockImplementation(refuses);
    const { user } = await openWizard();

    await activateTyped(user);
    await wait(4 * MINUTE + 30_000);
    heading("Paste the application ID");
    await wait(30_000);

    // The person's own attempt and ten automatic ones, then today's explanation.
    assert.equal(h.activate.mock.calls.length, 11);
    assert.ok(h.activate.mock.calls.slice(1).every(([input]) => (input as { automatic?: boolean }).automatic === true));
    await waitFor(() => heading("Activate the application"));
    assert.match(screen.getByRole("alert").textContent ?? "", /refused this application/);
    assert.equal(screen.queryByText("Paste an existing key"), null);
    await wait(5 * MINUTE);
    assert.equal(h.activate.mock.calls.length, 11);
    await user.click(screen.getByRole("button", { name: "Review ID" }));
    await user.click(screen.getByRole("button", { name: "Try again" }));
    screen.getByRole("button", { name: "Paste an existing key" });
  });

  test("Cancel stops the retries and explains the refusal", async () => {
    h.credential = createdAgo(MINUTE);
    h.activate.mockImplementation(refuses);
    const { user } = await openWizard();

    await activateTyped(user);
    await wait(30_000);
    assert.equal(h.activate.mock.calls.length, 2);
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    heading("Activate the application");
    assert.match(screen.getByRole("alert").textContent ?? "", /refused this application/);
    await wait(5 * MINUTE);
    assert.equal(h.activate.mock.calls.length, 2);
  });

  test("Back is unavailable during the retries, so an attempt under way that succeeds is not lost", async () => {
    h.credential = createdAgo(MINUTE);
    let accept: (() => void) | undefined;
    h.activate.mockImplementation((input, handlers) => {
      if (h.activate.mock.calls.length === 1) return refuses(input, handlers);
      accept = () => handlers.onSuccess?.({});
    });
    const { user } = await openWizard();

    await activateTyped(user);
    const back = screen.getByRole("button", { name: "Back" }) as HTMLButtonElement;
    assert.equal(back.disabled, true);
    await wait(30_000);
    assert.equal(h.activate.mock.calls.length, 2);
    assert.equal((screen.getByRole("button", { name: "Back" }) as HTMLButtonElement).disabled, true);

    await act(async () => accept?.());
    await waitFor(() => heading("Bank sync is ready"));
  });

  test("closing the wizard stops the retries", async () => {
    h.credential = createdAgo(MINUTE);
    h.activate.mockImplementation(refuses);
    const { user } = await openWizard();

    await activateTyped(user);
    await user.keyboard("{Escape}");
    await wait(5 * MINUTE);
    assert.equal(h.activate.mock.calls.length, 1);
  });

  test("another answer during the retries ends them, explained as it is today", async () => {
    h.credential = createdAgo(MINUTE);
    h.activate.mockImplementation((input, handlers) => (h.activate.mock.calls.length < 2 ? refuses(input, handlers) : handlers.onError?.(apiError("enable_banking_application_not_found"))));
    const { user } = await openWizard();

    await activateTyped(user);
    await wait(30_000);

    heading("Paste the application ID");
    await waitFor(() => assert.match(screen.getByRole("alert").textContent ?? "", /doesn't recognise this application ID/));
    await wait(5 * MINUTE);
    assert.equal(h.activate.mock.calls.length, 2);
  });

  test.each([
    ["a key created more than 30 minutes ago", () => createdAgo(31 * MINUTE)],
    ["an API that does not say when the key was created", () => PENDING_WITH_CERTIFICATE],
  ])("is not retried for %s", async (_case, credential) => {
    h.credential = credential();
    h.activate.mockImplementation(refuses);
    const { user } = await openWizard();

    await activateTyped(user);

    heading("Activate the application");
    assert.match(screen.getByRole("alert").textContent ?? "", /refused this application/);
    await wait(5 * MINUTE);
    assert.equal(h.activate.mock.calls.length, 1);
  });

  test("is not retried when the attempt needed the authenticator code, which works once", async () => {
    h.session = { user: { id: "user-1", twoFactorEnabled: true } };
    h.credential = createdAgo(MINUTE);
    h.activate.mockImplementation(refuses);
    const { user } = await openWizard();

    await user.type(screen.getByLabelText("Authenticator code"), "123456");
    await activateTyped(user);

    heading("Activate the application");
    await wait(5 * MINUTE);
    assert.equal(h.activate.mock.calls.length, 1);
  });
});

test("an application ID pasted with the text around it is taken out of it and checked", async () => {
  h.credential = PENDING;
  window.localStorage.setItem(STORAGE_KEY, "application_id");
  const { user } = await openWizard();

  await user.click(screen.getByLabelText("Application ID"));
  await user.paste(`Application ID\n${APPLICATION_ID}  Copy`);

  await waitFor(() => assert.equal(h.activate.mock.calls.length, 1));
  assert.deepEqual(h.activate.mock.calls[0]?.[0], { applicationId: APPLICATION_ID });
  assert.equal((screen.getByLabelText("Application ID") as HTMLInputElement).value, APPLICATION_ID);
});

test("a value with no application ID in it is refused here, without asking the server", async () => {
  h.credential = PENDING;
  window.localStorage.setItem(STORAGE_KEY, "application_id");
  const { user } = await openWizard();

  await user.click(screen.getByLabelText("Application ID"));
  await user.paste("My WonderMoney app");
  assert.match(screen.getByRole("alert").textContent ?? "", /doesn't look like an application ID/);

  await user.clear(screen.getByLabelText("Application ID"));
  await user.type(screen.getByLabelText("Application ID"), "3fa85f64-5717");
  await user.click(screen.getByRole("button", { name: "Activate" }));
  assert.match(screen.getByRole("alert").textContent ?? "", /doesn't look like an application ID/);
  assert.equal(h.activate.mock.calls.length, 0);
});

test("reopened with a key waiting, step 2 downloads the same certificate again instead of making one", async () => {
  h.credential = PENDING_WITH_CERTIFICATE;
  const { user } = await openWizard();
  const writeText = vi.spyOn(navigator.clipboard, "writeText");
  const created: Blob[] = [];
  const createObjectURL = vi.fn((blob: Blob) => {
    created.push(blob);
    return "blob:certificate";
  });
  Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });

  heading("Create the application");
  await user.click(screen.getByRole("button", { name: "Download the certificate again" }));
  assert.equal(await created[0]?.text(), CERTIFICATE.certificatePem);
  await user.click(screen.getByRole("button", { name: "Copy certificate" }));
  assert.deepEqual(writeText.mock.calls.at(-1), [CERTIFICATE.certificatePem]);
  await openOptions(user);
  assert.ok(screen.getByText(/certificate is kept until Dec 3, 2026/));
  assert.equal(screen.queryByRole("button", { name: "Create certificate" }), null);
  assert.equal((next() as HTMLButtonElement).disabled, false);
  assert.equal(h.create.mock.calls.length, 0);
});

test("a new certificate, with one waiting, is created only once the person confirms what it breaks", async () => {
  h.credential = PENDING_WITH_CERTIFICATE;
  h.create.mockImplementation(createsTheCertificate);
  const { user } = await openWizard();

  await openOptions(user);
  await user.click(screen.getByRole("button", { name: "Create a new certificate" }));
  const confirm = screen.getByRole("alertdialog");
  assert.match(confirm.textContent ?? "", /already uploaded to Enable Banking will stop working/);
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  assert.equal(h.create.mock.calls.length, 0);
  assert.equal(screen.queryByRole("alertdialog"), null);

  await user.click(screen.getByRole("button", { name: "Create a new certificate" }));
  await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Create a new certificate" }));
  assert.equal(h.create.mock.calls.length, 1);
  await waitFor(() => assert.equal(screen.queryByRole("alertdialog"), null));
  assert.ok(screen.getByRole("button", { name: "Download certificate" }));
});

test("the confirmation asks for the authenticator code when two-factor is on, and sends it", async () => {
  h.credential = PENDING_WITH_CERTIFICATE;
  h.session = { user: { id: "user-1", twoFactorEnabled: true } };
  const { user } = await openWizard();

  await openOptions(user);
  await user.click(screen.getByRole("button", { name: "Create a new certificate" }));
  const confirm = within(screen.getByRole("alertdialog"));
  await user.type(confirm.getByLabelText("Authenticator code"), "123456");
  await user.click(confirm.getByRole("button", { name: "Create a new certificate" }));
  assert.deepEqual(h.create.mock.calls[0]?.[0], { totpCode: "123456" });
});

test.each([
  ["totp_required", "Enter your authenticator code to continue.", true],
  ["invalid_totp", "That authenticator code is not valid.", true],
  ["session_not_fresh", "For your security, sign in again before setting up your key.", false],
  ["anything_else", "Something went wrong. Please try again.", false],
])("%s stays on step 4 with its message", async (code, message, asksForCode) => {
  h.credential = PENDING;
  h.activate.mockImplementation((_input, { onError }) => onError?.(apiError(code)));
  window.localStorage.setItem(STORAGE_KEY, "application_id");
  const { user } = await openWizard();

  await user.type(screen.getByLabelText("Application ID"), APPLICATION_ID);
  await user.click(screen.getByRole("button", { name: "Activate" }));

  assert.equal(screen.getByRole("alert").textContent, message);
  assert.equal(screen.queryByRole("button", { name: /^Go to step/ }), null);
  assert.equal(Boolean(screen.queryByLabelText("Authenticator code")), asksForCode);
  heading("Paste the application ID");
});

test("with the authenticator code still to enter, a paste only fills the field", async () => {
  h.credential = PENDING;
  h.session = { user: { id: "user-1", twoFactorEnabled: true } };
  window.localStorage.setItem(STORAGE_KEY, "application_id");
  const { user } = await openWizard();

  await user.click(screen.getByLabelText("Application ID"));
  await user.paste(APPLICATION_ID);
  assert.equal(h.activate.mock.calls.length, 0);
  await user.type(screen.getByLabelText("Authenticator code"), "654321");
  await user.click(screen.getByRole("button", { name: "Activate" }));
  assert.deepEqual(h.activate.mock.calls[0]?.[0], { applicationId: APPLICATION_ID, totpCode: "654321" });
});

test("resume: closing and reopening comes back to the step, and the server's pending key outranks the browser", async () => {
  h.credential = PENDING;
  const { user } = await openWizard();
  // A certificate waits on the server: past sign-in, with its expiry and a way to replace it.
  heading("Create the application");
  assert.ok(screen.getByText(/A certificate is waiting until Dec 3, 2026/));
  assert.ok(screen.getByRole("button", { name: "Create a new certificate" }));
  await user.click(next());
  heading("Activate the application");
  assert.equal(window.localStorage.getItem(STORAGE_KEY), "activate");

  await user.keyboard("{Escape}");
  assert.equal(screen.queryByRole("dialog"), null);
  await user.click(screen.getByRole("button", { name: "Open wizard" }));
  heading("Activate the application");
});

test("resume: in a new browser session the remembered step and the server's credential decide where it opens", async () => {
  window.localStorage.setItem(STORAGE_KEY, "application_id");
  h.credential = PENDING;
  await openWizard();
  heading("Paste the application ID");
  cleanup();

  // The pending key lapsed: there is no certificate to register any more.
  h.credential = null;
  await openWizard();
  heading("Create the application");
  assert.equal((next() as HTMLButtonElement).disabled, true);
  cleanup();

  window.localStorage.removeItem(STORAGE_KEY);
  await openWizard();
  heading("Sign in to Enable Banking");
});

test("\"I already have a key\" leaves the wizard for the paste form, which also goes on to the bank list", async () => {
  window.localStorage.setItem(STORAGE_KEY, "create_application");
  const { onChooseBank, user } = await openWizard();

  await openOptions(user);
  await user.click(screen.getByRole("button", { name: "I already have a key" }));
  assert.equal(screen.queryByRole("heading", { name: "Create the application" }), null);
  assert.ok(screen.getByTestId("paste-key-form"));
  h.pasteDialog?.onSaved?.();
  assert.equal(onChooseBank.mock.calls.length, 1);
});

test("a certificate whose key was removed since is not offered again: step 2 creates a new one", async () => {
  h.create.mockImplementation(createsTheCertificate);
  window.localStorage.setItem(STORAGE_KEY, "create_application");
  const { user } = await openWizard();
  await user.click(screen.getByRole("button", { name: "Create certificate" }));
  assert.ok(screen.getByRole("button", { name: "Download certificate" }));

  await user.keyboard("{Escape}");
  // Removed in Settings (or lapsed): the server has no pending key any more.
  h.credential = null;
  await user.click(screen.getByRole("button", { name: "Open wizard" }));

  heading("Create the application");
  assert.equal(screen.queryByRole("button", { name: "Download certificate" }), null);
  assert.ok(screen.getByRole("button", { name: "Create certificate" }));
  assert.equal((next() as HTMLButtonElement).disabled, true);
});

test("pending_credential_missing drops the certificate, so step 2 offers a new one instead of looping", async () => {
  h.create.mockImplementation(createsTheCertificate);
  h.activate.mockImplementation((_input, { onError }) => {
    h.credential = null;
    onError?.(apiError("enable_banking_pending_credential_missing"));
  });
  window.localStorage.setItem(STORAGE_KEY, "create_application");
  const { user } = await openWizard();
  await user.click(screen.getByRole("button", { name: "Create certificate" }));
  await user.click(next());
  await user.click(next());
  await user.type(screen.getByLabelText("Application ID"), APPLICATION_ID);
  await user.click(screen.getByRole("button", { name: "Activate" }));

  await user.click(screen.getByRole("button", { name: "Go to step 2: Create the application" }));
  heading("Create the application");
  assert.equal(screen.queryByRole("button", { name: "Download certificate" }), null);
  assert.ok(screen.getByRole("button", { name: "Create certificate" }));
});

test("the authenticator code is cleared after every attempt, failed ones included", async () => {
  h.credential = PENDING;
  h.session = { user: { id: "user-1", twoFactorEnabled: true } };
  h.activate.mockImplementation((_input, { onError }) => onError?.(apiError("invalid_totp")));
  window.localStorage.setItem(STORAGE_KEY, "application_id");
  const { user } = await openWizard();

  await user.type(screen.getByLabelText("Application ID"), APPLICATION_ID);
  await user.type(screen.getByLabelText("Authenticator code"), "111111");
  await user.click(screen.getByRole("button", { name: "Activate" }));

  assert.equal((screen.getByLabelText("Authenticator code") as HTMLInputElement).value, "");
  assert.equal((screen.getByLabelText("Application ID") as HTMLInputElement).value, APPLICATION_ID);
});

test("a session too old to set up a key asks to sign in again before step 1, and comes back to the wizard", async () => {
  h.session = {
    session: { createdAt: new Date(Date.now() - 23.5 * 60 * 60 * 1000).toISOString() },
    user: { id: "user-1", twoFactorEnabled: false },
  };
  const assign = vi.fn();
  const originalLocation = window.location;
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { assign, origin: "http://localhost", pathname: "/en/settings", search: "?tab=bank-provider" },
  });
  try {
    const { user } = await openWizard();

    heading("Connect to Enable Banking");
    assert.equal(screen.queryByText("Step 1 of 4"), null);
    await user.click(screen.getByRole("button", { name: "Sign in again" }));

    await waitFor(() => assert.equal(assign.mock.calls.length, 1));
    assert.equal(h.signOut.mock.calls.length, 1);
    const login = new URL(String(assign.mock.calls[0]?.[0]));
    assert.equal(login.pathname, "/en/auth/login");
    assert.equal(login.searchParams.get("next"), "/en/settings?tab=bank-provider");
    assert.match(window.sessionStorage.getItem("wm:enable-banking-setup:reopen") ?? "", /"path":"\/en\/settings"/);
  } finally {
    Object.defineProperty(window, "location", { configurable: true, value: originalLocation });
  }
});

test("back from signing in again, the wizard opens itself on that page, once", async () => {
  window.sessionStorage.setItem(
    "wm:enable-banking-setup:reopen",
    JSON.stringify({ at: Date.now(), path: window.location.pathname }),
  );
  render(
    <NextIntlClientProvider locale="en" messages={enCommon} timeZone="UTC">
      <Host onChooseBank={vi.fn()} />
      <Host onChooseBank={vi.fn()} />
    </NextIntlClientProvider>,
  );

  await waitFor(() => heading("Sign in to Enable Banking"));
  assert.equal(screen.getAllByRole("dialog").length, 1);
  assert.equal(window.sessionStorage.getItem("wm:enable-banking-setup:reopen"), null);
});

test("session_not_fresh on step 4 offers to sign in again", async () => {
  h.credential = PENDING;
  h.activate.mockImplementation((_input, { onError }) => onError?.(apiError("session_not_fresh")));
  window.localStorage.setItem(STORAGE_KEY, "application_id");
  const { user } = await openWizard();

  await user.type(screen.getByLabelText("Application ID"), APPLICATION_ID);
  await user.click(screen.getByRole("button", { name: "Activate" }));
  assert.ok(screen.getByRole("button", { name: "Sign in again" }));
});

test("the paste form opened from the wizard says Update when a key is already active", async () => {
  h.credential = { ...PENDING, applicationId: APPLICATION_ID, status: "active" };
  window.localStorage.setItem(STORAGE_KEY, "create_application");
  const { user } = await openWizard();

  await openOptions(user);
  await user.click(screen.getByRole("button", { name: "I already have a key" }));
  assert.equal(h.pasteDialog?.isUpdate, true);
});

/** What the wizard sent analytics, in order. */
const tracked = () => h.track.mock.calls.map(([event, properties]) => [event, properties]);
const viewed = (step: string) => ["bank_key_setup_step_viewed", { step }];
const STARTED = ["bank_key_setup_started", { entry: "add_account" }];

test("analytics: one started per opening, from its entry point, then each step shown once", async () => {
  h.create.mockImplementation(createsTheCertificate);
  const { user } = await openWizard();
  await user.click(next());
  await user.click(screen.getByRole("button", { name: "Back" }));
  await user.click(next());
  await user.click(screen.getByRole("button", { name: "Create certificate" }));
  await user.click(next());

  assert.deepEqual(tracked(), [STARTED, viewed("sign_in"), viewed("create_application"), viewed("activate")]);

  // Closing and opening again is another opening.
  await user.keyboard("{Escape}");
  await waitFor(() => assert.equal(screen.queryByRole("dialog"), null));
  await user.click(screen.getByRole("button", { name: "Open wizard" }));
  heading("Activate the application");
  assert.deepEqual(tracked().slice(4), [STARTED, viewed("activate")]);
});

test("analytics: a whole setup sends each step once, in order, and nothing it was given", async () => {
  h.session = { user: { id: "user-1", twoFactorEnabled: true } };
  h.create.mockImplementation(createsTheCertificate);
  h.activate.mockImplementation((_input, { onSuccess }) => onSuccess?.({}));
  const { user } = await openWizard();
  await user.click(next());
  await user.type(screen.getByLabelText("Authenticator code"), "123456");
  await user.click(screen.getByRole("button", { name: "Create certificate" }));
  await user.click(next());
  await user.click(next());
  await user.type(screen.getByLabelText("Application ID"), APPLICATION_ID);
  await user.type(screen.getByLabelText("Authenticator code"), "654321");
  await user.click(screen.getByRole("button", { name: "Activate" }));
  heading("Bank sync is ready");

  assert.deepEqual(tracked(), [
    STARTED,
    viewed("sign_in"),
    viewed("create_application"),
    viewed("activate"),
    viewed("application_id"),
    viewed("done"),
  ]);
  const sent = JSON.stringify(h.track.mock.calls);
  for (const secret of [APPLICATION_ID, "123456", "654321", "BEGIN CERTIFICATE", "user-1", SETUP.redirectUrl]) {
    assert.equal(sent.includes(secret), false, secret);
  }
});

test("analytics: a step behind the sign-in-again notice is not counted as shown", async () => {
  h.session = {
    session: { createdAt: new Date(Date.now() - 23.5 * 60 * 60 * 1000).toISOString() },
    user: { id: "user-1", twoFactorEnabled: false },
  };
  await openWizard();

  heading("Connect to Enable Banking");
  assert.deepEqual(tracked(), [STARTED]);
});

test("analytics: nothing is sent while the wizard is closed", () => {
  render(
    <NextIntlClientProvider locale="en" messages={enCommon} timeZone="UTC">
      <Host onChooseBank={vi.fn()} />
    </NextIntlClientProvider>,
  );

  assert.deepEqual(tracked(), []);
});

test.each(["sign_in", "create_application", "activate", "application_id"])(
  "offers the host's manual form from %s without changing the saved certificate",
  async (step) => {
    if (step !== "sign_in") h.credential = PENDING_WITH_CERTIFICATE;
    window.localStorage.setItem(STORAGE_KEY, step);
    const onChooseManual = vi.fn();
    const { user, onChooseBank } = await openWizard(vi.fn(), onChooseManual);
    assert.equal(screen.queryByRole("button", { name: "Add an account manually instead" }), null);
    await openOptions(user);
    assert.ok(screen.getByText(/You can close this setup and continue later/));
    await user.click(
      screen.getByRole("button", { name: "Add an account manually instead" }),
    );
    assert.equal(onChooseManual.mock.calls.length, 1);
    assert.equal(onChooseBank.mock.calls.length, 0);
    assert.equal(screen.queryByRole("dialog"), null);
    assert.equal(h.create.mock.calls.length, 0);
    assert.equal(h.activate.mock.calls.length, 0);
    if (step !== "sign_in") {
      assert.equal(window.localStorage.getItem(STORAGE_KEY), step);
      assert.equal(h.credential, PENDING_WITH_CERTIFICATE);
    }
  },
);

test("the default manual escape opens the existing account dialog and leaves setup resumable", async () => {
  h.credential = PENDING_WITH_CERTIFICATE;
  window.localStorage.setItem(STORAGE_KEY, "application_id");
  const { user } = await openWizard();
  await openOptions(user);
  await user.click(
    screen.getByRole("button", { name: "Add an account manually instead" }),
  );
  assert.ok(screen.getByTestId("manual-account-form"));
  await user.click(
    screen.getByRole("button", { name: "Cancel manual account" }),
  );
  await user.click(screen.getByRole("button", { name: "Open wizard" }));
  heading("Paste the application ID");
  assert.equal(
    h.credential.pending?.certificatePem,
    CERTIFICATE.certificatePem,
  );
  assert.equal(h.create.mock.calls.length, 0);
  assert.equal(h.activate.mock.calls.length, 0);
});

const importButton = () =>
  screen.queryByRole("button", { name: "Import a statement instead" });

test("importing instead starts with an account, then opens the import on it, and leaves setup resumable", async () => {
  h.credential = PENDING_WITH_CERTIFICATE;
  window.localStorage.setItem(STORAGE_KEY, "create_application");
  const { user } = await openWizard();
  await openOptions(user);
  await user.click(importButton()!);
  assert.equal(screen.queryByTestId("statement-import"), null);
  await user.click(
    screen.getByRole("button", { name: "Create manual account" }),
  );
  assert.deepEqual(h.push.mock.calls, [["/accounts/12?start=import"]]);
  assert.equal(
    window.localStorage.getItem(STORAGE_KEY),
    "create_application",
  );
  assert.equal(h.activate.mock.calls.length, 0);
});

test("importing instead opens the import at once with an account to write to", async () => {
  h.accounts = [{ accountKey: 3 }];
  const { user } = await openWizard();
  await openOptions(user);
  await user.click(importButton()!);
  assert.ok(screen.getByTestId("statement-import"));
  assert.equal(screen.queryByTestId("manual-account-form"), null);
});

test("importing is not offered by a server that takes no files", async () => {
  h.importAvailable = false;
  const { user } = await openWizard();
  await openOptions(user);
  assert.ok(screen.getByRole("button", { name: "Add an account manually instead" }));
  assert.equal(importButton(), null);
});

test.each(["create_application", "activate", "application_id"])(
  "%s links directly to the provider Control Panel, and stays open for the return",
  async (step) => {
    h.credential = PENDING_WITH_CERTIFICATE;
    window.localStorage.setItem(STORAGE_KEY, step);
    const { user } = await openWizard();
    const link = screen.getByRole("link", { name: "Open Control Panel" });
    assert.equal(link.getAttribute("href"), ENABLE_BANKING_APPLICATIONS_URL);
    assert.equal(link.getAttribute("target"), "_blank");
    link.addEventListener("click", (event) => event.preventDefault());
    await user.click(link);
    assert.ok(screen.getByRole("dialog"));
  },
);

test("signing back in to resume setup only offers the Enable Banking connection", async () => {
  h.session = {
    user: { id: "user-1", twoFactorEnabled: false },
    session: {
      createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString(),
    },
  };
  h.credential = PENDING_WITH_CERTIFICATE;
  await openWizard(vi.fn(), vi.fn());

  heading("Connect to Enable Banking");
  const { options, signInAgain } = enCommon.bankProvider.wizard;
  assert.ok(screen.getByText(signInAgain.body));
  assert.ok(screen.getByRole("button", { name: signInAgain.action }));
  assert.equal(screen.queryByRole("button", { name: options.action }), null);
});

test("step 2 lists the values in the order of Enable Banking's form, with the person's own email for data protection", async () => {
  h.session = { user: { email: "person@example.test", id: "user-1", twoFactorEnabled: false } };
  const { user } = await openWizard();
  await user.click(next());

  const copyButtons = screen
    .getAllByRole("button", { name: /^Copy / })
    .map((button) => button.getAttribute("aria-label"));
  assert.deepEqual(copyButtons, [
    "Copy Application name",
    "Copy Allowed redirect URLs",
    "Copy Application description",
    "Copy Email for data protection matters",
    "Copy Privacy URL of the application",
    "Copy Terms URL of the application",
  ]);
  assert.ok(screen.getByDisplayValue("person@example.test"));
});

test("step 2 leaves out the data protection email when the session has none", async () => {
  const { user } = await openWizard();
  await user.click(next());

  assert.equal(screen.queryByRole("button", { name: "Copy Email for data protection matters" }), null);
  assert.ok(screen.getByRole("button", { name: "Copy Application name" }));
});

test("step 2 keeps a tick on every value copied, says a failed copy on its row, and starts again on the next visit", async () => {
  const { user } = await openWizard();
  const writeText = vi.spyOn(navigator.clipboard, "writeText");
  await user.click(next());

  await user.click(screen.getByRole("button", { name: "Copy Application name" }));
  await user.click(screen.getByRole("button", { name: "Copy Allowed redirect URLs" }));
  assert.equal(screen.getAllByText("Copied").length, 2);

  writeText.mockRejectedValueOnce(new Error("denied"));
  await user.click(screen.getByRole("button", { name: "Copy Terms URL of the application" }));
  assert.match(screen.getByRole("alert").textContent ?? "", /Couldn't copy/);
  assert.equal(screen.getAllByText("Copied").length, 2);

  await user.click(screen.getByRole("button", { name: "Back" }));
  await user.click(next());
  assert.equal(screen.queryAllByText("Copied").length, 0);
});

/** A floating window as Document Picture-in-Picture opens one: its own document and clipboard. */
function fakeFloatingWindow() {
  // An iframe's document: like the floating window's, it has a window of its own.
  const frame = document.createElement("iframe");
  document.documentElement.appendChild(frame);
  const floatingDocument = frame.contentDocument as Document;
  const listeners = new Map<string, () => void>();
  const clipboard = { writeText: vi.fn(async (_text: string) => {}) };
  const floating = {
    addEventListener: (type: string, listener: () => void) => listeners.set(type, listener),
    close: vi.fn(() => listeners.get("pagehide")?.()),
    document: floatingDocument,
    navigator: { clipboard },
    removeEventListener: (type: string) => listeners.delete(type),
  };
  const requestWindow = vi.fn(async () => floating as unknown as Window);
  Object.defineProperty(window, "documentPictureInPicture", {
    configurable: true,
    value: { requestWindow },
  });
  return { clipboard, floating, floatingDocument, frame, requestWindow };
}

test("where the browser can, the steps move into a floating window above Enable Banking, and come back", async () => {
  const { clipboard, floating, floatingDocument, frame, requestWindow } = fakeFloatingWindow();
  try {
    const { user } = await openWizard();
    await user.click(next());

    await user.click(screen.getByRole("button", { name: "Keep the steps on top" }));
    assert.equal(requestWindow.mock.calls.length, 1);
    assert.deepEqual(h.track.mock.calls.at(-1), [
      "bank_key_setup_floating_guide_opened",
      { step: "create_application" },
    ]);

    const inFloating = within(floatingDocument.body);
    await waitFor(() => inFloating.getByRole("heading", { name: "Create the application" }));
    assert.ok(inFloating.getByText("Step 2 of 4"));
    // The page's dialog says where the steps went, and has nothing to copy any more.
    assert.ok(screen.getByText(/The steps are in a small window/));
    assert.equal(screen.queryByRole("button", { name: "Copy Application name" }), null);

    // Copying from the floating window uses its own clipboard, where the click happened.
    inFloating.getByRole("button", { name: "Copy Application name" }).click();
    await waitFor(() => assert.deepEqual(clipboard.writeText.mock.calls.at(-1), [SETUP.applicationName]));
    // Actions that open a dialog on the page stay out of the floating window.
    assert.equal(inFloating.queryByRole("button", { name: "I already have a key" }), null);

    // Its steps start from their titles too.
    for (const [press, title] of [
      ["Back", "Sign in to Enable Banking"],
      ["Next", "Create the application"],
    ]) {
      act(() => inFloating.getByRole("button", { name: press }).click());
      assert.ok(floatingDocument.activeElement === inFloating.getByRole("heading", { name: title }), `focus on "${title}"`);
    }

    await user.click(screen.getByRole("button", { name: "Bring the steps back here" }));
    assert.equal(floating.close.mock.calls.length, 1);
    heading("Create the application");
    assert.ok(screen.getByRole("button", { name: "Copy Application name" }));
  } finally {
    frame.remove();
    Reflect.deleteProperty(window, "documentPictureInPicture");
  }
});

test("without Document Picture-in-Picture there is no floating window to offer", async () => {
  const { user } = await openWizard();
  await user.click(next());

  assert.equal(screen.queryByRole("button", { name: "Keep the steps on top" }), null);
});

test("a link's step opens the wizard there while a key waits, ahead of the step this browser remembers", async () => {
  window.localStorage.setItem(STORAGE_KEY, "application_id");
  h.credential = PENDING;
  const renderAt = () =>
    render(
      <NextIntlClientProvider locale="en" messages={enCommon} timeZone="UTC">
        <EnableBankingSetupWizard entry="home_card" open requestedStep="activate" onOpenChange={vi.fn()} onChooseBank={vi.fn()} />
      </NextIntlClientProvider>,
    );
  renderAt();
  heading("Activate the application");
  cleanup();

  // The key lapsed since the link was sent: there is nothing to activate, so a new certificate first.
  h.credential = null;
  renderAt();
  heading("Create the application");
});

const renderLinked = (requestedStep: ComponentProps<typeof EnableBankingSetupWizard>["requestedStep"]) => {
  render(
    <NextIntlClientProvider locale="en" messages={enCommon} timeZone="UTC">
      <EnableBankingSetupWizard entry="home_card" open requestedStep={requestedStep} onOpenChange={vi.fn()} onChooseBank={vi.fn()} />
    </NextIntlClientProvider>,
  );
};

test.each([
  ["sign_in", "Sign in to Enable Banking", "Sign in to Enable Banking"],
  ["create_application", "Create the application", "Create the application"],
  ["activate", "Activate the application", "Create the application"],
  ["application_id", "Paste the application ID", "Create the application"],
] as const)("the mobile app's link to %s opens there with a certificate, and where one is made without", (step, withCertificate, without) => {
  h.credential = PENDING;
  renderLinked(step);
  heading(withCertificate);
  cleanup();

  h.credential = null;
  renderLinked(step);
  heading(without);
});

test("a certificate made after a link to a later step is registered before moving on", async () => {
  h.create.mockImplementation(createsTheCertificate);
  renderLinked("activate");
  await userEvent.click(screen.getByRole("button", { name: "Create certificate" }));

  heading("Create the application");
  assert.ok(screen.getByRole("button", { name: "Download certificate" }));
  await userEvent.click(next());
  heading("Activate the application");
});

test.each([
  ["create_application", null, "create_application"],
  // Asked for a later step with no certificate: they are on making one.
  ["activate", null, "create_application"],
  ["sign_in", PENDING, "sign_in"],
  ["application_id", PENDING, "application_id"],
] as const)("on Home, signing in again from a link to %s comes back through the link, at the step they were on", async (requested, credential, step) => {
  h.credential = credential;
  h.session = {
    session: { createdAt: new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString() },
    user: { id: "user-1", twoFactorEnabled: false },
  };
  const assign = vi.fn();
  const originalLocation = window.location;
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { assign, origin: "http://localhost", pathname: "/en", search: "" },
  });
  try {
    renderLinked(requested);
    await userEvent.click(screen.getByRole("button", { name: "Sign in again" }));
    await waitFor(() => assert.equal(assign.mock.calls.length, 1));
    const login = new URL(String(assign.mock.calls[0]?.[0]));
    assert.equal(login.searchParams.get("next"), `/en?bankKeyStep=${step}`);
    // The link opens the setup: no other one on Home opens beside it.
    assert.equal(window.sessionStorage.getItem("wm:enable-banking-setup:reopen"), null);
  } finally {
    Object.defineProperty(window, "location", { configurable: true, value: originalLocation });
  }
});
