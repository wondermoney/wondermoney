// @vitest-environment jsdom
import assert from "node:assert/strict";

import {
  QueryClient,
  QueryClientProvider,
  type QueryKey,
  useQuery,
} from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { type ReactNode, useState } from "react";
import { afterEach, beforeAll, beforeEach, test, vi } from "vitest";

import IncomePage from "@/app/[locale]/(no-layout)/budgets/wizard/income/page";
import { useBudgetWizardStore } from "@/app/[locale]/(no-layout)/budgets/wizard/store";
import { goalsQueryKey } from "@/lib/api/goals/keys";
import { loanKeys } from "@/lib/api/loan/keys";
import type { KeyedRequestConfig } from "@/lib/api/request-key";
import { ruleToForm } from "@/lib/rules/rule-draft";
import { transactionListKeys } from "@/lib/utils/queryInvalidation";

import assets from "../messages/en/assets.json";
import budget from "../messages/en/budget.json";
import calculatorHandoff from "../messages/en/calculator-handoff.json";
import categories from "../messages/en/categories.json";
import common from "../messages/en/common.json";
import expenseGroups from "../messages/en/expense-groups.json";
import home from "../messages/en/home.json";
import loans from "../messages/en/loans.json";
import navigation from "../messages/en/navigation.json";
import onboarding from "../messages/en/onboarding.json";
import reports from "../messages/en/reports.json";
import rules from "../messages/en/rules.json";
import transactions from "../messages/en/transactions.json";
import AccountCreateOfflineModal from "./account/AccountCreateOfflineModal";
import AccountTransactionAddModal from "./account/AccountTransactionAddModal";
import { BudgetIncomeSection } from "./budget/BudgetIncomeSection";
import { CalculatorBudgetHandoffReview } from "./budget/CalculatorBudgetHandoffReview";
import WizardAddCategoryForm from "./budget/WizardAddCategoryForm";
import { CreateExpenseGroupDialog } from "./expense-group/CreateExpenseGroupDialog";
import { GroupMembersSection } from "./expense-group/GroupMembersSection";
import { RecordSettlementForm } from "./expense-group/RecordSettlementForm";
import AssignMoneyDialog from "./goals/AssignMoneyDialog";
import { CalculatorGoalHandoffReview } from "./goals/CalculatorGoalHandoffReview";
import FundTransactionFromGoalDialog from "./goals/FundTransactionFromGoalDialog";
import GoalCreateDialog from "./goals/GoalCreateDialog";
import MoveGoalMoneyDialog from "./goals/MoveGoalMoneyDialog";
import InstallmentPlanFormDialog from "./installments/InstallmentPlanFormDialog";
import LoanAdjustmentDialog from "./loan/LoanAdjustmentDialog";
import LoanFormDrawer from "./loan/LoanFormDrawer";
import LoanRateHistory from "./loan/LoanRateHistory";
import CryptoWalletFormDrawer from "./manual-asset/CryptoWalletFormDrawer";
import ManualAssetFormDrawer from "./manual-asset/ManualAssetFormDrawer";
import { ManualAssetImportFlow } from "./manual-asset/ManualAssetImportFlow";
import FirstRunAccountStep from "./onboarding/first-run/FirstRunAccountStep";
import PortfolioCreateDialog from "./portfolio/PortfolioCreateDialog";
import PortfolioTransactionAddModal from "./portfolio/PortfolioTransactionAddModal";
import { RuleEditorDialog } from "./rules/RuleEditorDialog";
import CategoryForm from "./settings/CategoryForm";
import { DrawerDialog } from "./ui/dialog-responsive";

/*
 * Every form that adds something, each with its own hook and only the network faked: its answer is
 * lost, the person presses the button again, and the second request is the first one with its key.
 * A form that sent something else the second time (the time of the press, say) would fail here.
 */

const h = vi.hoisted(() => ({
  account: {
    accountKey: 9,
    accountName: "Everyday",
    currencyKey: { code: "EUR", currencyKey: 151, description: "Euro" },
    myAccess: "owner",
    source: "manual",
  },
  api: {
    delete: vi.fn(),
    get: vi.fn(),
    patch: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
  },
  router: { push: vi.fn(), refresh: vi.fn(), replace: vi.fn() },
}));
vi.mock("@/lib/api/api", () => ({
  default: h.api,
  getApiUrl: () => "http://localhost:3001",
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
  usePathname: () => "/",
  useRouter: () => h.router,
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => h.router,
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/image", () => ({ default: () => null }));
vi.mock("@/lib/analytics/track", () => ({ track: vi.fn() }));
vi.mock("@/lib/auth/user-context", () => ({ useUser: () => null }));
vi.mock("@/lib/api/account/useAccounts", () => ({
  default: () => ({
    data: { accounts: [h.account], currencyCode: "EUR" },
    isSuccess: true,
  }),
}));
vi.mock("@/lib/calculator-handoff/client", () => ({
  clearCalculatorHandoffCookie: async () => undefined,
}));
vi.mock("./ui/DatePicker", () => ({
  default: ({ onSelect }: { onSelect: (date: Date) => void }) => (
    <button type="button" onClick={() => onSelect(new Date(2026, 5, 1))}>
      pick 1 June
    </button>
  ),
}));
vi.mock("./ui/TickerAutoComplete", () => ({
  default: ({ onTickerSelected }: { onTickerSelected: (v: string) => void }) => (
    <button type="button" onClick={() => onTickerSelected("ABC.US")}>
      pick ABC
    </button>
  ),
}));
vi.mock("./onboarding/first-run/FirstRunOnboardingRouteShell", () => ({
  useFirstRunOnboardingFooter: () => () => {},
}));

const euro = h.account.currencyKey;
const configs = {
  brokers: [],
  categories: [],
  currencies: [euro],
  financialInstitutions: [],
  financialTransactionTypes: [
    { financialTransactionTypeKey: 3, name: "DIVIDEND" },
  ],
  transactionTypes: [{ name: "CARD_PAYMENT", transactionTypeKey: 20 }],
};
const loan = {
  currency: euro,
  includeInNetWorth: true,
  initialAnnualInterestRateBps: 300,
  loanKey: 5,
  name: "Home loan",
  openingPrincipalBalance: 1000,
  outstandingPrincipal: 1000,
  rateType: "VARIABLE",
  securedAsset: null,
  status: "ACTIVE",
  type: "MORTGAGE",
} as const;
const member = (expenseGroupMemberKey: number, name: string) => ({
  appuserKey: null,
  email: null,
  expenseGroupMemberKey,
  isHouseholdMember: false,
  isYou: false,
  name,
  position: expenseGroupMemberKey,
});
const group = {
  archived: false,
  createdAt: "2026-11-01T00:00:00.000Z",
  currencyCode: "EUR",
  expenseGroupKey: 4,
  members: [member(1, "Ana"), member(3, "Sam")],
  name: "Lisbon trip",
  yourBalances: [],
};

/** What the reads answer; any other is empty. */
const READS: Record<string, unknown> = {
  "/v1/account/account-types": { accountTypes: [] },
  "/v1/account/currencies": { currencies: [euro] },
  "/v1/account/transaction-merchants": {
    transactionMerchants: [{ name: "Bakery", transactionMerchantKey: 77 }],
  },
  "/v1/category": { categories: [] },
  "/v1/configs": configs,
  "/v1/expense-groups/4/settlements/suggestions": { suggestions: [] },
  "/v1/goals": {
    goals: [
      {
        currencyCode: "EUR",
        goalKey: 2,
        name: "Trip",
        status: "active",
        targetAmount: 100,
      },
    ],
  },
  "/v1/goals/available-to-assign": { availableToAssign: 500 },
  "/v1/household": {
    members: [{ appuserKey: 1, role: "owner" }],
    viewerAppuserKey: 1,
  },
  "/v1/loan": { loans: [] },
  "/v1/loan/5/rate-periods": { ratePeriods: [] },
  "/v1/manual-assets": { assets: [] },
  "/v1/net-worth": {
    assets: { accounts: 0, portfolios: 0 },
    currencyCode: "EUR",
    liabilities: { loans: 0 },
    rows: [],
    totalNetWorth: 0,
    unsupportedCurrencies: { loans: 0, portfolios: 0 },
  },
  "/v1/portfolio": { portfolios: [{ name: "Main", portfolioKey: 5 }] },
  "/v1/tag": { tags: [] },
};

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
  window.matchMedia ??= ((media: string) => ({
    addEventListener: () => {},
    matches: true,
    media,
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  File.prototype.text ??= function (this: File) {
    return new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.readAsText(this);
    });
  };
});
beforeEach(() => {
  vi.stubGlobal("fetch", async () =>
    Response.json({ features: { ai: { ocr: false }, fileStorage: false } }),
  );
  h.api.get.mockImplementation(async (url: string) => ({
    data: READS[url.replace(/\/$/, "")] ?? {},
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  for (const method of Object.values(h.api)) method.mockReset();
  useBudgetWizardStore.getState().reset();
});

const type = async (label: RegExp | string, value: string) =>
  fireEvent.change(await screen.findByLabelText(label), { target: { value } });
const press = async (name: RegExp | string) =>
  fireEvent.click(await screen.findByRole("button", { name }));
const field = (name: string) => {
  const input = document.querySelector(`input[name="${name}"]`);
  assert.ok(input, name);
  return input;
};
const typeIn = (name: string, value: string) =>
  void fireEvent.change(field(name), { target: { value } });
const pick = async (trigger: HTMLElement, option: RegExp | string) => {
  trigger.focus();
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  fireEvent.click(await screen.findByRole("option", { name: option }));
};
const noop = () => {};

interface FormCase {
  /** As the app renders it: what `unmounts` is inside a dialog's content, or only there while open. */
  form: (dialog: {
    open: boolean;
    setOpen: (open: boolean) => void;
  }) => ReactNode;
  /** What closing does to the form's hook, and with it the key; `page`: there is nothing to close. */
  closed: "page" | "stays" | "unmounts";
  /** Kept open against Escape while it saves. */
  staysOpenWhileSaving?: true;
  /** Everything up to the button. */
  fill: () => Promise<unknown> | void;
  path: string;
  submit: RegExp | string;
}

const FORMS: Record<string, FormCase> = {
  "a manual account": {
    form: ({ open, setOpen }) => <AccountCreateOfflineModal isOpen={open} closeModal={() => setOpen(false)} />,
    fill: async () => {
      await type(/^Name/, "Savings");
      typeIn("currentBalance", "100");
    },
    closed: "stays",
    path: "/v1/account/offline",
    submit: common["add-account"],
  },
  "a manual account of the first run": {
    form: () => <FirstRunAccountStep />,
    fill: async () => {
      await press(/manual/i);
      await type(onboarding.onboarding.firstRun.connect.manualNameLabel, "Cash");
    },
    closed: "page",
    path: "/v1/account/offline",
    submit: onboarding.onboarding.firstRun.connect.manualSubmit,
  },
  "a transaction": {
    form: ({ open, setOpen }) => (
      <AccountTransactionAddModal
        accounts={[h.account] as never}
        isOpen={open}
        setOpen={setOpen}
        trigger={null}
      />
    ),
    fill: async () => {
      await screen.findByText("Card payment");
      typeIn("settlementAmount", "12");
      fireEvent.click(
        screen
          .getByText(common["transaction-merchant-placeholder"])
          .closest("button")!,
      );
      fireEvent.click(await screen.findByRole("option", { name: "Bakery" }));
    },
    closed: "stays",
    path: "/v1/account/9/transaction",
    submit: common["add-transaction"],
    staysOpenWhileSaving: true,
  },
  "a loan": {
    form: ({ open, setOpen }) => <LoanFormDrawer open={open} onOpenChange={setOpen} />,
    fill: async () => {
      await type(loans.loans.fields.name, "Home loan");
      typeIn("openingPrincipalBalance", "1000");
    },
    closed: "stays",
    path: "/v1/loan",
    submit: loans.loans.actions.add,
  },
  "a loan's adjustment": {
    form: ({ open, setOpen }) => <LoanAdjustmentDialog open={open} onOpenChange={setOpen} loan={loan as never} />,
    fill: () => type(/Balance on this date/, "900"),
    closed: "stays",
    path: "/v1/loan/5/adjustments",
    submit: "Add adjustment",
  },
  "a loan's rate": {
    form: () => <LoanRateHistory loan={loan as never} />,
    fill: async () => {
      await press("pick 1 June");
      await type(/Annual interest rate/, "3.75");
    },
    closed: "page",
    path: "/v1/loan/5/rate-periods",
    submit: "Add rate change",
  },
  "a goal": {
    form: ({ open, setOpen }) => <GoalCreateDialog isOpen={open} setOpen={setOpen} />,
    fill: () => {
      typeIn("name", "Trip");
      typeIn("targetAmount", "900");
    },
    closed: "unmounts",
    path: "/v1/goals",
    submit: common.goals.create,
  },
  "a goal from a calculator": {
    form: () => (
      <CalculatorGoalHandoffReview
        handoff={{
          currency: "EUR",
          goal: {
            monthlyContributionTarget: 120,
            presetKey: "irs_payable",
            targetAmount: 1440,
          },
          locale: "en",
          source: "toolIrsAnnual",
          target: "goal",
          version: 1,
        }}
      />
    ),
    fill: noop,
    closed: "page",
    path: "/v1/goals",
    submit: /^(Save|Create)/,
  },
  "money for a goal": {
    form: ({ open, setOpen }) => (
      <AssignMoneyDialog
        currencyCode="EUR"
        goalKey={2}
        isOpen={open}
        onOpenChange={setOpen}
      />
    ),
    fill: async () => {
      await screen.findByText(/500\.00/);
      typeIn("amount", "50");
    },
    closed: "stays",
    path: "/v1/goals/2/assign",
    submit: common.submit,
  },
  "money out of a goal": {
    form: ({ open, setOpen }) => (
      <MoveGoalMoneyDialog
        availableAmount={300}
        currencyCode="EUR"
        goalKey={2}
        isOpen={open}
        onOpenChange={setOpen}
      />
    ),
    fill: () => typeIn("amount", "50"),
    closed: "stays",
    path: "/v1/goals/2/move-out",
    submit: common.submit,
  },
  "a payment from a goal": {
    form: ({ open, setOpen }) =>
      open && (
      <FundTransactionFromGoalDialog
        amounts={[{ currencyCode: "EUR", maxAmount: 90 }]}
        isOpen
        onOpenChange={setOpen}
        transactionKey={3}
      />
    ),
    fill: () => type(/^Amount/, "20"),
    closed: "unmounts",
    path: "/v1/goals/2/fund-transaction",
    submit: common.goals["fund-transaction-submit"],
  },
  "a budget": {
    form: () => <IncomePage />,
    fill: noop,
    closed: "page",
    path: "/v1/budget",
    submit: common.continue,
  },
  "a budget from a calculator": {
    form: () => (
      <CalculatorBudgetHandoffReview
        budgets={[]}
        handoff={{
          currency: "EUR",
          incomes: [{ amount: 1500, id: "net_salary", recurrency: "MONTHLY" }],
          items: [],
          locale: "en",
          source: "toolNetSalary",
          target: "budget",
          version: 1,
        }}
      />
    ),
    fill: noop,
    closed: "page",
    path: "/v1/budget",
    submit: "Create budget",
  },
  "a budget's income from a calculator": {
    form: () => (
      <CalculatorBudgetHandoffReview
        budgets={[
          {
            accounts: [],
            budgetKey: 8,
            categories: [],
            currencyCode: "EUR",
            incomes: [],
            month: 5,
            name: "My budget",
            visibility: "personal",
            year: 2026,
          } as never,
        ]}
        handoff={{
          currency: "EUR",
          incomes: [{ amount: 1500, id: "net_salary", recurrency: "MONTHLY" }],
          items: [],
          locale: "en",
          source: "toolNetSalary",
          target: "budget",
          version: 1,
        }}
      />
    ),
    fill: noop,
    closed: "page",
    path: "/v1/budget/8/incomes",
    submit: "Save selected items",
  },
  "a budget's income": {
    form: () => (
      <BudgetIncomeSection
        budgetKey={9}
        currency="EUR"
        goals={null}
        incomes={[]}
        planned={0}
      />
    ),
    fill: async () => {
      await press("Add income");
      await type(/^Name/, "Rent");
      await type(/^Amount/, "300");
    },
    closed: "stays",
    path: "/v1/budget/9/incomes",
    submit: "Add Income",
  },
  "a portfolio": {
    form: ({ open, setOpen }) => <PortfolioCreateDialog isOpen={open} setOpen={setOpen} showTrigger={false} />,
    fill: async () => {
      fireEvent.change((await screen.findAllByRole("textbox"))[0]!, {
        target: { value: "Broker" },
      });
    },
    closed: "stays",
    path: "/v1/portfolio/",
    submit: /^(Create|Add|Submit|Save)/,
  },
  "a trade": {
    form: ({ open, setOpen }) => (
      <PortfolioTransactionAddModal
        defaultPortfolioId="5"
        isOpen={open}
        setOpen={setOpen}
        trigger={null}
      />
    ),
    fill: async () => {
      const placeholder = common["transaction-type-placeholder"];
      await pick(
        (await screen.findByText(placeholder)).closest("button")!,
        common["financial-transaction-type-DIVIDEND"],
      );
      await press("pick ABC");
      await type(/Quantity/, "10");
      await type(/Dividend per share/, "0.25");
    },
    closed: "stays",
    path: "/v1/portfolio/5/transaction",
    submit: common["add-transaction"],
  },
  "an asset": {
    form: ({ open, setOpen }) => (
      <ManualAssetFormDrawer open={open} onOpenChange={setOpen} userCurrency="EUR" />
    ),
    fill: async () => {
      await type(new RegExp(assets.assets.fields.name), "Flat");
      await type(new RegExp(assets.assets.fields.value), "250000");
    },
    closed: "stays",
    path: "/v1/manual-assets",
    submit: assets.assets.actions.add,
  },
  "a file of assets": {
    form: ({ open, setOpen }) => (
      <DrawerDialog open={open} onOpenChange={setOpen}>
        <ManualAssetImportFlow onClose={() => setOpen(false)} />
      </DrawerDialog>
    ),
    fill: async () => {
      fireEvent.change(document.querySelector('input[type="file"]')!, {
        target: {
          files: [
            new File(
              ["Name,Kind,Value,Currency\nFlat,property,250000,EUR"],
              "assets.csv",
              { type: "text/csv" },
            ),
          ],
        },
      });
      await screen.findByText("Flat");
    },
    closed: "unmounts",
    path: "/v1/manual-assets/import",
    submit: "Import 1 asset",
  },
  "a crypto wallet": {
    form: ({ open, setOpen }) => (
      <CryptoWalletFormDrawer chains={["ethereum"]} open={open} onOpenChange={setOpen} />
    ),
    fill: async () => {
      const { fields, wallet } = assets.assets;
      await type(new RegExp(fields.name), "Cold storage");
      await type(
        new RegExp(`^${wallet.fields.address}`),
        "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed",
      );
    },
    closed: "stays",
    path: "/v1/manual-assets/crypto-wallets",
    submit: assets.assets.wallet.actions.add,
  },
  "an expense group": {
    form: ({ open, setOpen }) => <CreateExpenseGroupDialog open={open} onOpenChange={setOpen} />,
    fill: async () => {
      fireEvent.change(screen.getByPlaceholderText("Lisbon trip"), {
        target: { value: "Trip" },
      });
    },
    closed: "stays",
    path: "/v1/expense-groups",
    submit: "Create group",
  },
  "a person in a group": {
    form: () => <GroupMembersSection group={group} readOnly={false} />,
    fill: async () => {
      await press("Add person");
      fireEvent.change(
        await screen.findByLabelText(
          expenseGroups.expenseGroups.create["person-name"],
        ),
        { target: { value: "Rui" } },
      );
    },
    closed: "unmounts",
    path: "/v1/expense-groups/4/members",
    submit: "Add person",
  },
  "a settlement": {
    form: ({ open, setOpen }) => (
      <DrawerDialog open={open} onOpenChange={setOpen}>
        <RecordSettlementForm
        group={group}
        prefill={{
          amount: 20,
          currencyCode: "EUR",
          fromMemberKey: 3,
          toMemberKey: 1,
        }}
        onCancel={() => setOpen(false)}
        onDone={() => setOpen(false)}
      />
      </DrawerDialog>
    ),
    fill: noop,
    closed: "unmounts",
    path: "/v1/expense-groups/4/settlements",
    submit: /^Record/,
  },
  "an installment plan": {
    form: ({ open, setOpen }) => (
      <InstallmentPlanFormDialog
        categories={[]}
        mode={{
          accountKey: 3,
          currency: "EUR",
          draft: { description: "Phone", installmentCount: 3, totalAmount: 300 },
          kind: "create",
        }}
        open={open}
        onOpenChange={setOpen}
      />
    ),
    fill: noop,
    closed: "stays",
    path: "/v1/installment-plans",
    submit: "Create plan",
  },
  "a rule": {
    form: ({ open, setOpen }) =>
      open && (
      <RuleEditorDialog
        initialForm={ruleToForm(
          {
            actions: [{ type: "mark_reviewed" }],
            conditions: [
              {
                field: "description",
                operator: "contains",
                source: "cleaned",
                value: "BAKERY",
              },
            ],
            match: "all",
            name: "Bread",
            stopProcessing: false,
          },
          "en",
        )}
        open
        onOpenChange={setOpen}
      />
    ),
    fill: noop,
    closed: "unmounts",
    path: "/v1/rule",
    submit: /^(Create|Save) rule/,
  },
  "a category": {
    form: ({ open, setOpen }) => (
      <DrawerDialog open={open} onOpenChange={setOpen}>
        <CategoryForm categories={[]} />
      </DrawerDialog>
    ),
    fill: () => type(/Name/, "Ferries"),
    closed: "unmounts",
    path: "/v1/category",
    submit: "Create",
  },
  "a category of the budget wizard": {
    form: () => <WizardAddCategoryForm budgetId="3" />,
    fill: async () => {
      await press(common["budget-show-advanced-category-options"]);
      fireEvent.change(
        await screen.findByRole("textbox", { name: new RegExp(common.name) }),
        { target: { value: "Rent" } },
      );
    },
    closed: "page",
    path: "/v1/category",
    submit: common["create-category"],
  },
};

const messages = {
  ...common,
  ...categories,
  ...navigation,
  ...home,
  ...onboarding,
  ...reports,
  ...transactions,
  ...assets,
  ...budget,
  ...calculatorHandoff,
  ...expenseGroups,
  ...loans,
  ...rules,
};

function Page({ form }: Pick<FormCase, "form">) {
  const [open, setOpen] = useState(true);
  return (
    <>
      {form({ open, setOpen })}
      <button type="button" onClick={() => setOpen(true)}>
        open again
      </button>
    </>
  );
}

/** What is read on opening and after a lost answer is done. */
const settle = () =>
  act(() => new Promise((resolve) => setTimeout(resolve, 20)));

async function show({ form, path, submit }: FormCase, beside?: ReactNode) {
  useBudgetWizardStore.getState().setHousehold({ householdSize: 2 });
  useBudgetWizardStore.getState().setDependents({ dependentsNum: 0 });
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <NextIntlClientProvider
        locale="en"
        messages={messages}
        timeZone="UTC"
        onError={() => {}}
      >
        <Page form={form} />
        {beside}
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  await settle();

  const sent = () => h.api.post.mock.calls.filter(([url]) => url === path);
  const button = () =>
    screen
      .getAllByRole<HTMLButtonElement>("button", { name: submit })
      .at(-1)!;
  const press = async () => {
    await waitFor(() => assert.equal(button().disabled, false));
    fireEvent.click(button());
  };
  const save = async (times: number) => {
    await press();
    await waitFor(() => assert.equal(sent().length, times));
    await settle();
  };
  const isShown = () => document.querySelector('[role="dialog"], form') !== null;
  const close = async () => {
    fireEvent.keyDown(document.body, { key: "Escape" });
    const cancel = screen.queryByRole("button", { name: "Cancel" });
    if (isShown() && cancel) fireEvent.click(cancel);
    await settle();
  };
  const reopen = async () => {
    fireEvent.click(screen.getByText("open again"));
    await settle();
  };
  return { button, close, isShown, press, reopen, save, sent };
}

const keyOf = (call: unknown[] | undefined) =>
  (call?.[2] as KeyedRequestConfig).headers["Idempotency-Key"];
const networkError = () => new Error("Network Error");

test.each(Object.entries(FORMS))(
  "%s: saving again after a lost answer sends the same request with the same key",
  async (_name, form) => {
    h.api.post.mockRejectedValue(networkError());
    const { save, sent } = await show(form);
    await form.fill();
    await save(1);
    await save(2);

    const [first, second] = sent();
    assert.match(keyOf(first), /^[\w-]{16,100}$/);
    assert.deepEqual(second, first);
  },
);

const DIALOGS = Object.entries(FORMS).filter(
  ([, { closed }]) => closed !== "page",
);

test.each(DIALOGS)(
  "%s: closed after a lost answer and opened again, the same entry has a key of its own",
  async (_name, form) => {
    h.api.post.mockRejectedValue(networkError());
    const { close, isShown, reopen, save, sent } = await show(form);
    await form.fill();
    await save(1);
    await close();
    assert.equal(isShown(), false);

    await reopen();
    await form.fill();
    await save(2);
    const [first, second] = sent();
    assert.notEqual(keyOf(second), keyOf(first));
  },
);

function ListOnPage({
  queryKey,
  read,
}: {
  queryKey: QueryKey;
  read: () => Promise<string>;
}) {
  useQuery({ queryFn: read, queryKey });
  return null;
}

test.each([
  ["a transaction", transactionListKeys[0]!],
  ["a trade", ["portfolio-transactions"]],
  ["a loan's adjustment", loanKeys.detail(5)],
  ["money for a goal", goalsQueryKey],
])(
  "%s: opened again while the list behind it cannot be read, nothing is sent until it is",
  async (name, queryKey) => {
    const form = FORMS[name]!;
    const read = vi.fn<() => Promise<string>>().mockResolvedValue("list");
    h.api.post.mockRejectedValue(networkError());
    const { close, press, reopen, save, sent } = await show(
      form,
      <ListOnPage queryKey={queryKey} read={read} />,
    );
    await form.fill();
    read.mockRejectedValue(networkError());
    await save(1);
    await close();
    await reopen();
    await form.fill();
    await press();
    await settle();
    assert.equal(sent().length, 1);

    // This press reads the list, and the next one saves.
    read.mockResolvedValue("list");
    await press();
    await settle();
    assert.equal(sent().length, 1);
    await save(2);
    assert.notEqual(keyOf(sent()[1]), keyOf(sent()[0]));
  },
);

test("a form stays busy while the API still works on an earlier request", async () => {
  const form = FORMS["a loan"]!;
  h.api.post.mockRejectedValueOnce(
    Object.assign(new Error("409"), {
      response: { data: { code: "request_key_in_progress" }, status: 409 },
    }),
  );
  h.api.post.mockReturnValue(new Promise(() => {}));
  const { button, press, sent } = await show(form);
  await form.fill();
  await press();
  await settle();
  // Between the two requests, and during the second.
  assert.equal(sent().length, 1);
  assert.equal(button().getAttribute("aria-busy"), "true");
  await waitFor(() => assert.equal(sent().length, 2), { timeout: 3_000 });
  assert.equal(button().getAttribute("aria-busy"), "true");
});

test("a form that stays after it saved gives the next entry a key of its own", async () => {
  const form = FORMS["a loan's rate"]!;
  h.api.post
    .mockRejectedValueOnce(networkError())
    .mockResolvedValue({ data: {} });
  const { save, sent } = await show(form);
  await form.fill();
  await save(1);
  await save(2);
  await form.fill();
  await save(3);
  const [first, repeat, next] = sent().map(keyOf);
  assert.equal(repeat, first);
  assert.notEqual(next, first);
});

test.each(Object.entries(FORMS))(
  "%s: shows that it is saving for as long as it takes",
  async (_name, form) => {
    let lose!: (error: Error) => void;
    h.api.post.mockImplementation(
      () => new Promise((_resolve, reject) => (lose = reject)),
    );
    const { button, close, isShown, press, reopen, save, sent } =
      await show(form);
    await form.fill();
    await press();
    await waitFor(() => assert.equal(sent().length, 1));
    assert.equal(button().disabled, true);
    assert.equal(button().getAttribute("aria-busy"), "true");
    if (form.closed === "page") return;

    await close();
    assert.equal(isShown(), form.staysOpenWhileSaving ?? false);
    if (form.staysOpenWhileSaving) return;
    // The answer is lost after the person left, and what they enter next is not a repeat.
    await act(async () => lose(networkError()));
    await settle();
    h.api.post.mockRejectedValue(networkError());
    await reopen();
    await form.fill();
    await save(2);
    assert.notEqual(keyOf(sent()[1]), keyOf(sent()[0]));
  },
);
