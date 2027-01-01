// @vitest-environment jsdom
import assert from "node:assert/strict";

import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, test, vi } from "vitest";

import { setAnalyticsCaptureContext } from "@/lib/analytics/capture-lifecycle";
import { setAnalyticsConsent } from "@/lib/analytics/consent";
import { openWithRouterHistory } from "@/lib/navigation/router-history-test-utils";

import common from "../../messages/en/common.json";
import homeMessages from "../../messages/en/home.json";
import navigation from "../../messages/en/navigation.json";
import onboarding from "../../messages/en/onboarding.json";
import { NoAccountsCard } from "./NoAccountsCard";

const copy = homeMessages.homeOverview.noAccounts;

type Open = { isOpen?: boolean; open?: boolean };

const h = vi.hoisted(() => ({
  accounts: { data: { accounts: [] as unknown[] }, isSuccess: true } as {
    data?: { accounts: unknown[] };
    isSuccess: boolean;
  },
  capture: vi.fn(),
  configured: true,
  enableBanking: true,
  waiting: false,
  keyKnown: true,
  choose: vi.fn(),
  householdKnown: true,
  demo: false as boolean | undefined,
  importAvailable: true,
  viewer: false,
  addModal: null as null | { onAddSyncAccountClick: () => void },
  credentialRequired: false,
  credentialEnabled: undefined as boolean | undefined,
  simplefin: false,
  instanceKnown: true,
  wizard: null as null | { entry?: string; onChooseBank: () => void; onChooseImport: () => void; onChooseManual: () => void; onOpenChange: (open: boolean) => void },
  search: "",
  manualModal: null as null | {
    closeModal: () => void;
    quickAdd?: boolean;
    onSuccess?: (account: { accountKey: number } | null) => void;
  },
  pushed: [] as string[],
}));

vi.mock("posthog-js", () => ({
  default: { __loaded: true, capture: h.capture },
}));
vi.mock("@/lib/utils/analytics-enabled", () => ({
  isAnalyticsEnabled: () => h.configured,
}));
vi.mock("@/lib/api/household/useHousehold", () => ({
  default: () => ({
    isSuccess: h.householdKnown,
    data: {
      viewerAppuserKey: 3,
      members: [{ appuserKey: 3, role: h.viewer ? "viewer" : "member" }],
    },
  }),
}));
vi.mock("@/lib/api/user/useProfile", () => ({
  default: () => ({ isSuccess: h.demo !== undefined, data: { demo: h.demo } }),
}));

vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: (href: string) => h.pushed.push(href) }),
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(h.search),
}));

vi.mock("@/lib/api/account/useAccounts", () => ({ default: () => h.accounts }));
vi.mock("@/lib/household/useHouseholdWriteAccess", () => ({
  useHouseholdWriteAccess: () => ({
    viewer: h.viewer,
    canWrite: !h.viewer,
  }),
}));
vi.mock("@/components/account/AccountCreateModal", () => ({
  default: (props: Open & { onAddSyncAccountClick: () => void }) => {
    h.addModal = props;
    return props.isOpen ? <div data-testid="add-account" /> : null;
  },
}));
vi.mock("@/components/account/AccountCreateSyncModal", () => ({
  default: (props: Open) =>
    props.isOpen ? <div data-testid="connect-bank" /> : null,
}));
vi.mock("@/components/account/AccountCreateOfflineModal", () => ({
  default: (
    props: Open & {
      closeModal: () => void;
      quickAdd?: boolean;
      onSuccess?: (account: { accountKey: number } | null) => void;
    },
  ) => {
    h.manualModal = props;
    return props.isOpen ? <div data-testid="manual-account" /> : null;
  },
}));
vi.mock("@/components/onboarding/first-run/useChooseGoal", () => ({
  useChooseGoal: () => ({ saving: false, choose: h.choose }),
}));
vi.mock("@/lib/api/user/useEnableBankingCredential", () => ({
  default: () => ({
    data: h.waiting ? { pending: {}, status: "pending" } : null,
    isSuccess: h.keyKnown,
  }),
}));
vi.mock("@/lib/api/user/useBankLinkCredential", () => ({
  default: ({ enabled }: { enabled?: boolean } = {}) => {
    h.credentialEnabled = enabled;
    return { credentialRequired: h.credentialRequired };
  },
}));
vi.mock("@/lib/api/instance/useInstance", () => ({
  useFeature: () => h.enableBanking,
  useInstanceKnown: () => h.instanceKnown,
}));
vi.mock("@/components/example/ExampleDataOption", () => ({
  ExampleDataOption: ({ source }: { source: string }) => (
    <button type="button">example from {source}</button>
  ),
}));
vi.mock("@/components/settings/Connections/SimplefinConnectButton", () => ({
  useSimplefinAvailable: () => h.simplefin,
}));
vi.mock("@/components/settings/BankProvider/EnableBankingSetupWizard", () => ({
  default: (props: Open & { entry: string; onChooseBank: () => void; onChooseImport: () => void; onChooseManual: () => void; onOpenChange: (open: boolean) => void }) => {
    h.wizard = props;
    return props.open ? <div data-testid="setup-wizard" /> : null;
  },
}));
vi.mock("@/components/account/StatementImportFlow", () => ({
  useStatementImportAvailable: () => h.importAvailable,
  default: (props: Open) =>
    props.open ? <div data-testid="statement-import" /> : null,
}));

beforeEach(() => {
  vi.stubGlobal("IntersectionObserver", class {
    constructor(private callback: (entries: { isIntersecting: boolean }[]) => void) {}
    observe() { this.callback([{ isIntersecting: true }]); }
    disconnect() {}
  });
  setAnalyticsCaptureContext("test", "ready");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.localStorage.clear();
  setAnalyticsCaptureContext(undefined, "suppressed");
  h.capture.mockClear();
  h.configured = true;
  h.enableBanking = true;
  h.keyKnown = true;
  h.waiting = false;
  h.choose.mockClear();
  h.demo = false;
  h.householdKnown = true;
  cleanup();
  h.accounts = { data: { accounts: [] }, isSuccess: true };
  h.importAvailable = true;
  h.viewer = false;
  h.addModal = null;
  h.credentialRequired = false;
  h.credentialEnabled = undefined;
  h.simplefin = false;
  h.instanceKnown = true;
  h.wizard = null;
  h.search = "";
  h.manualModal = null;
  h.pushed = [];
});

function card(props: React.ComponentProps<typeof NoAccountsCard> = {}) {
  return (
    <NextIntlClientProvider locale="en" messages={{ ...homeMessages, ...onboarding, ...common, ...navigation }}>
      <NoAccountsCard {...props} />
    </NextIntlClientProvider>
  );
}

function renderCard() {
  return render(card(), { reactStrictMode: true });
}

const option = (label: string) =>
  screen.getByRole("button", { name: new RegExp(label) });

test("a household with no accounts sees the three ways in", () => {
  renderCard();

  screen.getByRole("heading", { name: copy.title });
  option(copy.connect);
  option(copy.import);
  option(copy.manual);
  assert.equal(screen.getAllByRole("button")[0], option(copy.manual));
});

test("the example comes last, after the real ways in", () => {
  renderCard();
  assert.equal(
    screen.getAllByRole("button").at(-1)!.textContent,
    "example from home",
  );
});

test("it is not there once any account exists, nor while the list loads", () => {
  h.accounts = { data: { accounts: [{ accountKey: 1 }] }, isSuccess: true };
  const withAccount = renderCard();
  assert.equal(withAccount.container.innerHTML, "");
  withAccount.unmount();

  h.accounts = { data: undefined, isSuccess: false };
  const loading = renderCard();
  assert.equal(loading.container.innerHTML, "");
});

test("each option opens the flow the app already has", async () => {
  renderCard();

  await userEvent.click(option(copy.connect));
  screen.getByTestId("add-account");
  act(() => h.addModal!.onAddSyncAccountClick());
  screen.getByTestId("connect-bank");

  await userEvent.click(option(copy.import));
  screen.getByTestId("statement-import");

  await userEvent.click(option(copy.manual));
  screen.getByTestId("manual-account");
  assert.equal(h.manualModal?.quickAdd, true);
});

test("without a key, Connect a bank opens the setup wizard, which goes on to the bank list", async () => {
  h.credentialRequired = true;
  renderCard();

  await userEvent.click(option(copy.connect));
  screen.getByTestId("setup-wizard");
  assert.equal(screen.queryByTestId("add-account"), null);
  assert.equal(h.wizard?.entry, "home_card");
  act(() => h.wizard!.onChooseBank());
  screen.getByTestId("connect-bank");
});

test("without a key on a server that also offers SimpleFIN, Connect a bank opens the add-account dialog", async () => {
  h.credentialRequired = true;
  h.simplefin = true;
  renderCard();

  await userEvent.click(option(copy.connect));
  screen.getByTestId("add-account");
  assert.equal(screen.queryByTestId("setup-wizard"), null);
});

test("before the server has said which bank providers it has, Connect a bank waits for the answer", async () => {
  h.credentialRequired = true;
  h.instanceKnown = false;
  const view = renderCard();

  await userEvent.click(option(copy.connect));
  assert.equal(screen.queryByTestId("setup-wizard"), null);
  assert.equal(screen.queryByTestId("add-account"), null);

  h.instanceKnown = true;
  view.rerender(
    <NextIntlClientProvider locale="en" messages={homeMessages}>
      <NoAccountsCard />
    </NextIntlClientProvider>,
  );
  screen.getByTestId("setup-wizard");
});

test("the key is asked about only while the card shows", () => {
  renderCard();
  assert.equal(h.credentialEnabled, true);
  cleanup();

  h.accounts = { data: { accounts: [{ accountKey: 1 }] }, isSuccess: true };
  renderCard();
  assert.equal(h.credentialEnabled, false);
});

test("an import under way stays open when its new account takes the card away", async () => {
  const view = renderCard();
  await userEvent.click(option(copy.import));

  h.accounts = { data: { accounts: [{ accountKey: 1 }] }, isSuccess: true };
  view.rerender(
    <NextIntlClientProvider locale="en" messages={homeMessages}>
      <NoAccountsCard />
    </NextIntlClientProvider>,
  );

  assert.equal(screen.queryByRole("heading", { name: copy.title }), null);
  screen.getByTestId("statement-import");
});

test("a server that takes no statement files does not offer the import", () => {
  h.importAvailable = false;
  renderCard();

  assert.equal(
    screen.queryByRole("button", { name: new RegExp(copy.import) }),
    null,
  );
  option(copy.connect);
  option(copy.manual);
});

test("a SimpleFIN-only server still offers the bank choice", async () => {
  h.enableBanking = false;
  h.simplefin = true;
  renderCard();
  await userEvent.click(option(copy.connect));
  screen.getByTestId("add-account");
  assert.deepEqual(events(), [
    viewed,
    ["first_account_choice_selected", { presentation: "list", choice: "bank" }],
  ]);
});

test("without bank providers a connect link leaves the available choices usable", async () => {
  h.enableBanking = false;
  h.search = "start=connect";
  window.history.replaceState(null, "", "/en?start=connect");
  renderCard();

  assert.ok(!screen.queryByTestId("add-account"));
  assert.ok(!screen.queryByRole("button", { name: new RegExp(copy.connect) }));
  assert.equal(window.location.search, "");
  option(copy.import);
  await userEvent.click(option(copy.manual));
  screen.getByTestId("manual-account");
  assert.deepEqual(events(), [
    ["first_account_choices_viewed", { presentation: "list", choices: ["manual", "import"] }],
    ["first_account_choice_selected", { presentation: "list", choice: "manual" }],
  ]);
});

test("a press while providers load is dropped when banking is disabled", async () => {
  h.instanceKnown = false;
  const view = renderCard();
  await userEvent.click(option(copy.connect));
  h.instanceKnown = true;
  h.enableBanking = false;
  h.importAvailable = false;
  view.rerender(card());
  assert.ok(!screen.queryByTestId("add-account"));
  assert.deepEqual(events(), [
    ["first_account_choices_viewed", { presentation: "list", choices: ["manual"] }],
  ]);
});

test("a household viewer, who cannot add an account, is not offered one", () => {
  h.viewer = true;
  const view = renderCard();

  assert.equal(view.container.innerHTML, "");
});

test("a link opens the way in it names, once the card shows, and leaves the address", () => {
  for (const [start, flow] of [
    ["connect", "add-account"],
    ["import", "statement-import"],
    ["manual", "manual-account"],
  ] as const) {
    h.search = `start=${start}`;
    window.history.replaceState(null, "", `/en?start=${start}`);
    const view = renderCard();
    screen.getByTestId(flow);
    assert.deepEqual(events(), []);
    assert.equal(window.location.search, "");
    view.unmount();
  }
});

test("a used ?start= link does not come back with the next filter", () => {
  h.search = "start=manual&member=7";
  const router = openWithRouterHistory(`/en?${h.search}`);
  renderCard();
  router.restore();

  screen.getByTestId("manual-account");
  assert.equal(router.searchParams().toString(), "member=7");
});

test("a statement link still starts the import with an existing account, except for viewers", () => {
  h.search = "start=import";
  h.accounts = { data: { accounts: [{ accountKey: 1 }] }, isSuccess: true };
  h.viewer = true;
  const viewer = renderCard();
  assert.equal(screen.queryByTestId("statement-import"), null);
  viewer.unmount();
  h.viewer = false;
  renderCard();
  screen.getByTestId("statement-import");
  assert.equal(screen.queryByRole("heading", { name: copy.title }), null);
});

test("a statement link starts the import while a bank key waits, which hides Home's other ways in", () => {
  h.search = "start=import";
  h.waiting = h.credentialRequired = true;
  render(card({ goal: "spending" }), { reactStrictMode: true });
  screen.getByTestId("statement-import");
  assert.equal(screen.queryByTestId("resume-import"), null);
});

test("a manual link needs an empty household and an import link needs storage", () => {
  h.search = "start=manual";
  h.accounts = { data: { accounts: [{ accountKey: 1 }] }, isSuccess: true };
  const withAccount = renderCard();
  assert.equal(withAccount.container.innerHTML, "");
  withAccount.unmount();

  h.search = "start=import";
  h.accounts = { data: { accounts: [] }, isSuccess: true };
  h.importAvailable = false;
  renderCard();
  assert.equal(screen.queryByTestId("statement-import"), null);
  screen.getByRole("heading", { name: copy.title });
});

test("an account added by hand opens on its own page, where its first transactions go in", async () => {
  renderCard();
  await userEvent.click(option(copy.manual));

  act(() => h.manualModal!.onSuccess!({ accountKey: 12 }));
  assert.deepEqual(h.pushed, ["/accounts/12"]);

  // Should the list not show it, the person stays where they are.
  act(() => h.manualModal!.onSuccess!(null));
  assert.deepEqual(h.pushed, ["/accounts/12"]);
});

test("the bank wizard hands over to Home's statement import", async () => {
  h.credentialRequired = true;
  renderCard();
  await userEvent.click(option(copy.connect));
  act(() => {
    h.wizard!.onOpenChange(false);
    h.wizard!.onChooseImport();
  });
  assert.equal(screen.queryByTestId("setup-wizard"), null);
  screen.getByTestId("statement-import");
});

test("the bank wizard returns Home to its quick manual account flow", async () => {
  h.credentialRequired = true;
  renderCard();
  await userEvent.click(option(copy.connect));
  screen.getByTestId("setup-wizard");
  act(() => h.wizard!.onChooseManual());
  assert.equal(screen.queryByTestId("setup-wizard"), null);
  screen.getByTestId("manual-account");
  assert.equal(h.manualModal?.quickAdd, true);
});

const events = () => h.capture.mock.calls.map(([event, properties]) => [event, properties]);
const viewed = ["first_account_choices_viewed", { presentation: "list", choices: ["manual", "import", "bank"] }];

test("only an eligible card in the viewport counts, once until it leaves Home", () => {
  let intersect!: (visible: boolean) => void;
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
      intersect = (isIntersecting) => callback([{ isIntersecting }]);
    }
    observe() {}
    disconnect() {}
  });
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  const view = renderCard();
  intersect(true);
  intersect(false);
  hidden.mockReturnValue(false);
  document.dispatchEvent(new Event("visibilitychange"));
  assert.deepEqual(events(), []);
  intersect(true);
  view.rerender(card());
  intersect(false);
  intersect(true);
  assert.deepEqual(events(), [viewed]);
  h.accounts = { isSuccess: true, data: { accounts: [{}] } };
  view.rerender(card());
  intersect(true); // A queued callback after the card disappeared.
  assert.deepEqual(events(), [viewed]);
  h.accounts = { isSuccess: true, data: { accounts: [] } };
  view.rerender(card());
  intersect(true);
  assert.deepEqual(events(), [viewed, viewed]);
});

test("waits for account, role, profile and capability answers and omits unavailable import", () => {
  h.accounts = { isSuccess: false };
  const view = renderCard();
  h.accounts = { isSuccess: false, data: { accounts: [] } };
  view.rerender(card());
  h.accounts.isSuccess = true;
  h.householdKnown = false;
  view.rerender(card());
  h.householdKnown = true;
  h.viewer = true;
  view.rerender(card());
  h.viewer = false;
  h.demo = undefined;
  view.rerender(card());
  h.demo = true;
  view.rerender(card());
  h.demo = false;
  h.instanceKnown = false;
  view.rerender(card());
  assert.deepEqual(events(), []);
  h.instanceKnown = true;
  h.importAvailable = false;
  view.rerender(card());
  assert.deepEqual(events(), [
    ["first_account_choices_viewed", { presentation: "list", choices: ["manual", "bank"] }],
  ]);
});

for (const [label, choice] of [
  [copy.manual, "manual"],
  [copy.import, "import"],
  [copy.connect, "bank"],
] as const) {
  test(`only the Home press selects ${choice}`, async () => {
    h.credentialRequired = true;
    const view = renderCard();
    await userEvent.click(option(label));
    if (choice === "bank") act(() => h.wizard!.onChooseManual());
    view.rerender(card());
    assert.deepEqual(events(), [viewed, ["first_account_choice_selected", { presentation: "list", choice }]]);
  });
}

test("a press before the first visibility callback counts the view, closing keeps it counted", async () => {
  vi.stubGlobal("IntersectionObserver", class {
    observe() {}
    disconnect() {}
  });
  renderCard();
  assert.deepEqual(events(), []);
  await userEvent.click(option(copy.manual));
  act(() => h.manualModal!.closeModal());
  await userEvent.click(option(copy.manual));
  const selected = ["first_account_choice_selected", { presentation: "list", choice: "manual" }];
  assert.deepEqual(events(), [viewed, selected, selected]);
});

test("a manual link bypasses the card until the dialog closes", () => {
  h.search = "start=manual";
  renderCard();
  assert.deepEqual(events(), []);
  act(() => h.manualModal!.closeModal());
  assert.deepEqual(events(), [viewed]);
});

test("declining analytics or running without a key keeps the flow and sends nothing", async () => {
  for (const configured of [true, false]) {
    h.configured = configured;
    setAnalyticsConsent(configured ? "denied" : "granted");
    const view = renderCard();
    await userEvent.click(option(copy.manual));
    screen.getByTestId("manual-account");
    view.unmount();
  }
  assert.deepEqual(events(), []);
});

test("no impression for a temporary fallback, hidden options, or a waiting bank key", () => {
  const view = render(card({ homeReady: false }));
  view.rerender(card({ hideOptions: true }));
  h.keyKnown = false;
  view.rerender(card({ goal: "spending" }));
  h.keyKnown = true;
  h.waiting = h.credentialRequired = true;
  view.rerender(card({ goal: "spending" }));
  assert.deepEqual(events(), []);
  h.waiting = false;
  view.rerender(card({ goal: "spending" }));
  assert.deepEqual(events(), [
    ["first_account_choices_viewed", { presentation: "suggested", choices: ["import", "manual"] }],
  ]);
});

test("a waiting bank key leaves the statement import as the only other way in", async () => {
  h.waiting = h.credentialRequired = true;
  const view = render(card({ goal: "spending" }));
  assert.equal(screen.getAllByRole("button").length, 1);
  await userEvent.click(option(copy.import));
  screen.getByTestId("statement-import");
  assert.deepEqual(events(), [
    ["in_app_nudge_interacted", { action: "clicked", choice: "import", nudge: "waiting_bank_key_card" }],
  ]);
  view.unmount();

  h.importAvailable = false;
  render(card({ goal: "spending" }));
  assert.equal(screen.queryAllByRole("button").length, 0);
});

test("a deferred goal exposes only its account actions until all starting points open", async () => {
  const view = render(card({ goal: "budget" }));
  view.rerender(card({ goal: "budget" }));
  const suggested = ["first_account_choices_viewed", { presentation: "suggested", choices: ["manual"] }];
  assert.deepEqual(events(), [suggested]);
  await userEvent.click(screen.getByTestId("resume-budget"));
  assert.deepEqual(h.pushed, ["/budgets/wizard/visibility"]);
  await userEvent.click(option("Change goal"));
  await userEvent.click(screen.getByTestId("signup-goal-spending"));
  assert.equal(h.choose.mock.calls[0]?.[0], "spending");
  assert.deepEqual(events(), [suggested]);
  await userEvent.click(option("Back"));
  await userEvent.click(option("All starting points"));
  await userEvent.click(option("Connect your bank"));
  screen.getByTestId("add-account");
  assert.deepEqual(events(), [
    suggested, suggested,
    ["first_account_choices_viewed", { presentation: "list", choices: ["bank", "import", "manual"] }],
    ["first_account_choice_selected", { presentation: "list", choice: "bank" }],
  ]);
});

test("no providers or storage leaves only manual setup after deferral", async () => {
  h.importAvailable = h.enableBanking = false;
  render(card({ goal: "spending" }));
  await userEvent.click(screen.getByTestId("resume-manual"));
  screen.getByTestId("manual-account");
  assert.deepEqual(events(), [
    ["first_account_choices_viewed", { presentation: "suggested", choices: ["manual"] }],
    ["first_account_choice_selected", { presentation: "suggested", choice: "manual" }],
  ]);
});

test("a deferred import opens exactly the statement flow", async () => {
  render(card({ goal: "spending" }));
  await userEvent.click(screen.getByTestId("resume-import"));
  screen.getByTestId("statement-import");
  assert.deepEqual(events(), [
    ["first_account_choices_viewed", { presentation: "suggested", choices: ["import", "manual"] }],
    ["first_account_choice_selected", { presentation: "suggested", choice: "import" }],
  ]);
});
