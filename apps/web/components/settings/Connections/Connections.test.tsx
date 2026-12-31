// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeAll, test, vi } from "vitest";

import type { BankConnection } from "@/lib/api/banking/useBankConnections";
import type { LegacyBankMigrationReview } from "@/lib/api/banking/useLegacyBankMigration";
import {
  instanceFeatures,
  queryClientWithInstance,
} from "@/lib/api/instance/instance-fixture";
import { profileQueryKey } from "@/lib/api/user/useProfile";

import enCommon from "../../../messages/en/common.json";
import Connections from "./Connections";

/*
 * Settings → Bank connections, starting empty: connecting SimpleFIN from the Add account dialog
 * swaps the empty state for the connections table as soon as the new connection is listed. The
 * connect flow has to finish anyway, and the account lists have to refresh once the first sync
 * has brought the accounts in. An account added by hand from the same dialog opens on its own
 * page, which offers its first transactions.
 */

const server = vi.hoisted(() => ({
  accountsFetches: 0,
  connections: [] as BankConnection[],
  connectionsFailed: false,
  migrationReview: null as LegacyBankMigrationReview | null,
  search: "",
  syncOpen: false,
  viewer: false,
  householdLoading: false,
  post: vi.fn(),
  toastSuccess: vi.fn(),
  push: vi.fn(),
  offline: null as null | {
    isOpen: boolean;
    onSuccess?: (account: { accountKey: number } | null) => void;
  },
}));

vi.mock("@/lib/api/api", () => ({
  default: {
    delete: vi.fn(),
    get: (url: string) => {
      if (url === "/v1/user/user-1/requisitions")
        return Promise.resolve({ data: { requisitions: [] } });
      if (url === "/v1/banking/connections")
        return server.connectionsFailed
          ? Promise.reject(new Error("Offline"))
          : Promise.resolve({ data: { connections: server.connections } });
      if (url === "/v1/banking/legacy-migration")
        return Promise.resolve({ data: { legacyAccountCount: 0, pending: [] } });
      if (url === "/v1/banking/legacy-migration/51")
        return Promise.resolve({ data: server.migrationReview });
      if (url === "/v1/user/enable-banking-credential")
        return Promise.resolve({ data: null });
      return Promise.reject(new Error(`unexpected GET ${url}`));
    },
    post: server.post,
  },
}));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(server.search) }));
vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: server.toastSuccess },
}));
vi.mock("@/lib/auth/user-context", () => ({
  useUser: () => ({ id: "user-1" }),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, href }: { children: React.ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
  usePathname: () => "/settings",
  useRouter: () => ({ push: server.push, refresh: () => {}, replace: () => {} }),
}));
vi.mock("@/lib/household/useHouseholdWriteAccess", () => ({
  useHouseholdWriteAccess: () => ({
    viewer: server.viewer,
    canWrite: !server.viewer && !server.householdLoading,
  }),
}));
// The Enable Banking dialog has its own tests, so only whether it opens is read here; the
// manual-account one is read for where it leads once the account exists.
vi.mock("@/components/account/AccountCreateSyncModal", () => ({
  default: ({ isOpen }: { isOpen: boolean }) => {
    server.syncOpen = isOpen;
    return null;
  },
}));
vi.mock("@/components/account/AccountCreateOfflineModal", () => ({
  default: (props: NonNullable<typeof server.offline>) => {
    server.offline = props;
    return null;
  },
}));

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
  window.matchMedia ??= ((query: string) => ({
    matches: true,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});

afterEach(() => {
  cleanup();
  server.accountsFetches = 0;
  server.connections = [];
  server.connectionsFailed = false;
  server.migrationReview = null;
  server.search = "";
  server.syncOpen = false;
  server.viewer = false;
  server.householdLoading = false;
  server.post.mockReset();
  server.toastSuccess.mockReset();
  server.push.mockReset();
  server.offline = null;
});

const m = enCommon.simplefin;
// A synthetic setup token: base64 of a made-up claim URL, built here so no token-shaped literal is committed.
const TOKEN = btoa("https://bridge.simplefin.org/simplefin/claim/TEST");

function simplefin(overrides: Partial<BankConnection> = {}): BankConnection {
  return {
    accessType: "open_banking",
    accounts: [],
    bankId: null,
    connectionId: 7,
    dataFreshAsOf: null,
    daysUntilExpiry: null,
    expiresAt: null,
    institutionName: "Example Credit Union",
    lastError: null,
    provider: "SimpleFIN",
    status: "processing",
    ...overrides,
  };
}

/** Stands in for any account list on the page: it counts how often accounts are read. */
function AccountsProbe() {
  useQuery({
    queryKey: ["accounts"],
    queryFn: () => {
      server.accountsFetches += 1;
      return { accounts: [] };
    },
  });
  return null;
}

function renderSettings(
  bankSyncProviders: ("enable_banking" | "simplefin")[] = [
    "enable_banking",
    "simplefin",
  ],
) {
  const client = queryClientWithInstance(
    instanceFeatures({ bankSyncProviders }),
  );
  client.setQueryData(profileQueryKey, { bankSyncCredentials: "instance" });
  render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={enCommon} timeZone="UTC">
        <Connections />
        <AccountsProbe />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

test("reports a failed connection list and reloads it when retried", async () => {
  const user = userEvent.setup();
  server.connectionsFailed = true;
  server.connections = [simplefin()];
  renderSettings();

  const retry = await screen.findByRole("button", { name: enCommon["try-again"] });
  assert.ok(!screen.queryByText(enCommon["no-connections"]));
  server.connectionsFailed = false;
  await user.click(retry);
  await screen.findByText("Example Credit Union");
});

test("keeps a suggested match and asks for a choice when the bank account has no confirmed match", async () => {
  server.search = "tab=connections&legacyBankMigration=51";
  server.migrationReview = {
    accounts: [
      {
        candidates: [{ accountKey: 10, accountName: "Everyday", currency: "EUR", historyThrough: "2026-06-01", lastFour: "0154", sameIban: true }],
        currency: "EUR",
        lastFour: "0154",
        name: "Checking",
        suggestedAccountKey: 10,
      },
      {
        candidates: [{ accountKey: 11, accountName: "Emergency fund", currency: "EUR", historyThrough: null, lastFour: null, sameIban: false }],
        currency: "EUR",
        lastFour: null,
        name: "Savings",
        suggestedAccountKey: null,
      },
    ],
    bankName: "Test Bank",
    status: "review",
  };
  server.post.mockResolvedValue({ data: { accountsLinked: 1 } });
  renderSettings();
  const confirm = await screen.findByRole<HTMLButtonElement>("button", { name: "Confirm and start sync" });
  const checking = screen.getByRole("combobox", { name: /checking/i });
  const savings = screen.getByRole("combobox", { name: /savings/i });

  assert.match(checking.textContent ?? "", /link to everyday/i);
  assert.match(savings.textContent ?? "", /choose what to do/i);
  assert.equal(confirm.disabled, true);
  assert.equal(server.post.mock.calls.length, 0);

  const user = userEvent.setup();
  await user.click(checking);
  assert.equal(screen.queryByRole("option", { name: "Add as a new account" }), null);
  await user.keyboard("{Escape}");
  await user.click(savings);
  await user.click(screen.getByRole("option", { name: "Skip this account" }));
  await user.click(confirm);

  await screen.findByText(/your accounts are connected/i);
  assert.deepEqual(server.post.mock.calls, [["/v1/banking/legacy-migration/51", { decisions: [
    { accountKey: 10, action: "link", candidate: 0, historyThrough: "2026-06-01" },
    { action: "skip", candidate: 1 },
  ] }]]);
});

test("connecting SimpleFIN from an empty Settings page finishes, and the account lists refresh after the first sync", async () => {
  server.post.mockImplementation(async () => {
    server.connections = [simplefin()];
    return { data: { connectionId: 7, incidentId: "incident-1" } };
  });
  renderSettings();
  const user = userEvent.setup();

  await screen.findByText(enCommon["no-connections"]);
  await user.click(screen.getByRole("button", { name: enCommon["add-account"] }));
  await user.click(await screen.findByRole("button", { name: m.connect }));
  await user.click(await screen.findByLabelText(m["token-label"]));
  await user.paste(TOKEN);
  await user.click(screen.getByRole("button", { name: m.submit }));

  // The new connection replaced the empty state, and the dialog still finished: it said so and
  // closed.
  await screen.findByText(m["connections-title"]);
  await waitFor(() =>
    assert.deepEqual(server.toastSuccess.mock.calls, [[m.success]]),
  );
  assert.equal(screen.queryByLabelText(m["token-label"]) === null, true);
  const readsBeforeFirstSync = server.accountsFetches;

  server.connections = [
    simplefin({
      accounts: [{ accountKey: 11, accountName: "Everyday checking" }],
      dataFreshAsOf: "2026-11-13T09:00:00.000Z",
      status: "connected",
    }),
  ];

  await screen.findByText("Everyday checking", undefined, { timeout: 5000 });
  await waitFor(() =>
    assert.equal(server.accountsFetches, readsBeforeFirstSync + 1),
  );
});

const connectBank = () =>
  screen.queryByRole("button", { name: enCommon["connect-a-bank"] });

test("with a bank connected, another one starts the same bank dialog", async () => {
  server.connections = [simplefin()];
  renderSettings();
  await screen.findByText("Example Credit Union");
  assert.equal(server.syncOpen, false);

  await userEvent.click(connectBank()!);
  assert.equal(server.syncOpen, true);
});

test("a server with only SimpleFIN offers SimpleFIN alone", async () => {
  server.connections = [simplefin()];
  renderSettings(["simplefin"]);
  await screen.findByText("Example Credit Union");

  assert.equal(connectBank(), null);
  assert.ok(screen.getByRole("button", { name: m.connect }));
});

test.each([
  ["with a bank connected", [simplefin()], "Example Credit Union"],
  ["with nothing connected", [], enCommon["no-connections"]],
])("a household viewer is offered no new connection, %s", async (_label, connections, shown) => {
  server.viewer = true;
  server.connections = connections;
  renderSettings();
  await screen.findByText(shown);

  assert.equal(connectBank(), null);
  assert.equal(screen.queryByRole("button", { name: m.connect }), null);
  assert.equal(
    screen.queryByRole("button", { name: enCommon["add-account"] }),
    null,
  );
  assert.equal(screen.queryByRole("button", { name: m.disconnect }), null);
});

test("while the household loads, its connections show without anything to change", async () => {
  server.householdLoading = true;
  server.connections = [simplefin()];
  renderSettings();
  await screen.findByText("Example Credit Union");

  assert.equal(connectBank(), null);
  assert.equal(screen.queryByRole("button", { name: m.connect }), null);
  assert.equal(screen.queryByRole("button", { name: m.disconnect }), null);
});

test("an account added by hand from an empty Settings page opens on its own page", async () => {
  renderSettings();
  const user = userEvent.setup();

  await screen.findByText(enCommon["no-connections"]);
  await user.click(screen.getByRole("button", { name: enCommon["add-account"] }));
  await user.click(
    await screen.findByRole("button", { name: new RegExp(enCommon.unlinked) }),
  );
  assert.equal(server.offline?.isOpen, true);

  act(() => server.offline!.onSuccess!({ accountKey: 17 }));
  assert.deepEqual(server.push.mock.calls, [["/accounts/17"]]);

  // Should the list not tell which account is new, Settings stays as it is.
  act(() => server.offline!.onSuccess!(null));
  assert.deepEqual(server.push.mock.calls, [["/accounts/17"]]);
});
