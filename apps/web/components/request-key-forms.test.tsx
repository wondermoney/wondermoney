// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeAll, beforeEach, test, vi } from "vitest";

import IncomePage from "@/app/[locale]/(no-layout)/budgets/wizard/income/page";
import { useBudgetWizardStore } from "@/app/[locale]/(no-layout)/budgets/wizard/store";
import { ruleToForm } from "@/lib/rules/rule-draft";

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
import CreateGoalForm from "./goals/CreateGoalForm";
import FundTransactionFromGoalDialog from "./goals/FundTransactionFromGoalDialog";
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
vi.mock("./ui/dialog-responsive", () => ({
  DrawerDialog: ({
    children,
    footer,
  }: {
    children: ReactNode;
    footer?: ReactNode;
  }) => (
    <div>
      {children}
      {footer}
    </div>
  ),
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
  form: ReactElement;
  /** Everything up to the button. */
  fill: () => Promise<unknown> | void;
  path: string;
  submit: RegExp | string;
}

const FORMS: Record<string, FormCase> = {
  "a manual account": {
    form: <AccountCreateOfflineModal isOpen closeModal={noop} />,
    fill: async () => {
      await type(/^Name/, "Savings");
      typeIn("currentBalance", "100");
    },
    path: "/v1/account/offline",
    submit: common["add-account"],
  },
  "a manual account of the first run": {
    form: <FirstRunAccountStep />,
    fill: async () => {
      await press(/manual/i);
      await type(onboarding.onboarding.firstRun.connect.manualNameLabel, "Cash");
    },
    path: "/v1/account/offline",
    submit: onboarding.onboarding.firstRun.connect.manualSubmit,
  },
  "a transaction": {
    form: (
      <AccountTransactionAddModal
        accounts={[h.account] as never}
        isOpen
        setOpen={noop}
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
    path: "/v1/account/9/transaction",
    submit: common["add-transaction"],
  },
  "a loan": {
    form: <LoanFormDrawer open onOpenChange={noop} />,
    fill: async () => {
      await type(loans.loans.fields.name, "Home loan");
      typeIn("openingPrincipalBalance", "1000");
    },
    path: "/v1/loan",
    submit: loans.loans.actions.add,
  },
  "a loan's adjustment": {
    form: <LoanAdjustmentDialog open onOpenChange={noop} loan={loan as never} />,
    fill: () => type(/Balance on this date/, "900"),
    path: "/v1/loan/5/adjustments",
    submit: "Add adjustment",
  },
  "a loan's rate": {
    form: <LoanRateHistory loan={loan as never} />,
    fill: async () => {
      await press("pick 1 June");
      await type(/Annual interest rate/, "3.75");
    },
    path: "/v1/loan/5/rate-periods",
    submit: "Add rate change",
  },
  "a goal": {
    form: <CreateGoalForm />,
    fill: () => {
      typeIn("name", "Trip");
      typeIn("targetAmount", "900");
    },
    path: "/v1/goals",
    submit: common.goals.create,
  },
  "a goal from a calculator": {
    form: (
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
    path: "/v1/goals",
    submit: /^(Save|Create)/,
  },
  "money for a goal": {
    form: (
      <AssignMoneyDialog
        currencyCode="EUR"
        goalKey={2}
        isOpen
        onOpenChange={noop}
      />
    ),
    fill: async () => {
      await screen.findByText(/500\.00/);
      typeIn("amount", "50");
    },
    path: "/v1/goals/2/assign",
    submit: common.submit,
  },
  "money out of a goal": {
    form: (
      <MoveGoalMoneyDialog
        availableAmount={300}
        currencyCode="EUR"
        goalKey={2}
        isOpen
        onOpenChange={noop}
      />
    ),
    fill: () => typeIn("amount", "50"),
    path: "/v1/goals/2/move-out",
    submit: common.submit,
  },
  "a payment from a goal": {
    form: (
      <FundTransactionFromGoalDialog
        amounts={[{ currencyCode: "EUR", maxAmount: 90 }]}
        isOpen
        onOpenChange={noop}
        transactionKey={3}
      />
    ),
    fill: () => type(/^Amount/, "20"),
    path: "/v1/goals/2/fund-transaction",
    submit: common.goals["fund-transaction-submit"],
  },
  "a budget": {
    form: <IncomePage />,
    fill: noop,
    path: "/v1/budget",
    submit: common.continue,
  },
  "a budget from a calculator": {
    form: (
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
    path: "/v1/budget",
    submit: "Create budget",
  },
  "a budget's income from a calculator": {
    form: (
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
    path: "/v1/budget/8/incomes",
    submit: "Save selected items",
  },
  "a budget's income": {
    form: (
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
    path: "/v1/budget/9/incomes",
    submit: "Add Income",
  },
  "a portfolio": {
    form: <PortfolioCreateDialog isOpen setOpen={noop} showTrigger={false} />,
    fill: async () => {
      fireEvent.change((await screen.findAllByRole("textbox"))[0]!, {
        target: { value: "Broker" },
      });
    },
    path: "/v1/portfolio/",
    submit: /^(Create|Add|Submit|Save)/,
  },
  "a trade": {
    form: (
      <PortfolioTransactionAddModal
        defaultPortfolioId="5"
        isOpen
        setOpen={noop}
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
    path: "/v1/portfolio/5/transaction",
    submit: common["add-transaction"],
  },
  "an asset": {
    form: (
      <ManualAssetFormDrawer open onOpenChange={noop} userCurrency="EUR" />
    ),
    fill: async () => {
      await type(new RegExp(assets.assets.fields.name), "Flat");
      await type(new RegExp(assets.assets.fields.value), "250000");
    },
    path: "/v1/manual-assets",
    submit: assets.assets.actions.add,
  },
  "a file of assets": {
    form: <ManualAssetImportFlow onClose={noop} />,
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
    path: "/v1/manual-assets/import",
    submit: "Import 1 asset",
  },
  "a crypto wallet": {
    form: (
      <CryptoWalletFormDrawer chains={["ethereum"]} open onOpenChange={noop} />
    ),
    fill: async () => {
      const { fields, wallet } = assets.assets;
      await type(new RegExp(fields.name), "Cold storage");
      await type(
        new RegExp(`^${wallet.fields.address}`),
        "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed",
      );
    },
    path: "/v1/manual-assets/crypto-wallets",
    submit: assets.assets.wallet.actions.add,
  },
  "an expense group": {
    form: <CreateExpenseGroupDialog open onOpenChange={noop} />,
    fill: async () => {
      fireEvent.change(screen.getByPlaceholderText("Lisbon trip"), {
        target: { value: "Trip" },
      });
    },
    path: "/v1/expense-groups",
    submit: "Create group",
  },
  "a person in a group": {
    form: <GroupMembersSection group={group} readOnly={false} />,
    fill: async () => {
      await press("Add person");
      fireEvent.change(
        await screen.findByLabelText(
          expenseGroups.expenseGroups.create["person-name"],
        ),
        { target: { value: "Rui" } },
      );
    },
    path: "/v1/expense-groups/4/members",
    submit: "Add person",
  },
  "a settlement": {
    form: (
      <RecordSettlementForm
        group={group}
        prefill={{
          amount: 20,
          currencyCode: "EUR",
          fromMemberKey: 3,
          toMemberKey: 1,
        }}
        onCancel={noop}
        onDone={noop}
      />
    ),
    fill: noop,
    path: "/v1/expense-groups/4/settlements",
    submit: /^Record/,
  },
  "an installment plan": {
    form: (
      <InstallmentPlanFormDialog
        categories={[]}
        mode={{
          accountKey: 3,
          currency: "EUR",
          draft: { description: "Phone", installmentCount: 3, totalAmount: 300 },
          kind: "create",
        }}
        open
        onOpenChange={noop}
      />
    ),
    fill: noop,
    path: "/v1/installment-plans",
    submit: "Create plan",
  },
  "a rule": {
    form: (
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
        onOpenChange={noop}
      />
    ),
    fill: noop,
    path: "/v1/rule",
    submit: /^(Create|Save) rule/,
  },
  "a category": {
    form: <CategoryForm categories={[]} />,
    fill: () => type(/Name/, "Ferries"),
    path: "/v1/category",
    submit: "Create",
  },
  "a category of the budget wizard": {
    form: <WizardAddCategoryForm budgetId="3" />,
    fill: async () => {
      await press(common["budget-show-advanced-category-options"]);
      fireEvent.change(
        await screen.findByRole("textbox", { name: new RegExp(common.name) }),
        { target: { value: "Rent" } },
      );
    },
    path: "/v1/category",
    submit: common["create-category"],
  },
};

test.each(Object.entries(FORMS))(
  "%s: saving again after a lost answer sends the same request with the same key",
  async (_name, { fill, form, path, submit }) => {
    useBudgetWizardStore.getState().setHousehold({ householdSize: 2 });
    useBudgetWizardStore.getState().setDependents({ dependentsNum: 0 });
    h.api.post.mockRejectedValue(new Error("Network Error"));
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <NextIntlClientProvider
          locale="en"
          messages={{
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
          }}
          timeZone="UTC"
          onError={() => {}}
        >
          {form}
        </NextIntlClientProvider>
      </QueryClientProvider>,
    );
    // What is read on opening fills in defaults, such as the currency.
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    await fill();

    const sent = () => h.api.post.mock.calls.filter(([url]) => url === path);
    const save = async (times: number) => {
      const buttons = await screen.findAllByRole("button", { name: submit });
      const button = buttons.at(-1) as HTMLButtonElement;
      await waitFor(() => assert.equal(button.disabled, false));
      fireEvent.click(button);
      await waitFor(() => assert.equal(sent().length, times));
      // The lists are read again behind the form.
      await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    };
    await save(1);
    await save(2);

    const [first, second] = sent();
    assert.match(first![2].headers["Idempotency-Key"], /^[\w-]{16,100}$/);
    assert.deepEqual(second, first);
  },
);
