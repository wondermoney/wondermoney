// @vitest-environment jsdom
import type { ComponentType, ReactElement } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { CalculatorHandoffPayload } from "@/lib/calculatorHandoff";
import {
  IRS_ANNUAL_COUPLE_EXAMPLE,
  IRS_ANNUAL_EXAMPLE,
  computeIrsAnnual,
  computeIrsAnnualCouple,
} from "@/lib/calculators/irsAnnual";
import { SAVINGS_GOAL_LIMITS } from "@/lib/calculators/savingsGoal";
import type { Lang } from "@/lib/i18nLocale";
import { formatMoney } from "@/lib/numberFormat";
import { getTranslations } from "@/lib/translations";
import { FIXTURE_OFFERS } from "@/lib/calculators/electricityTariffComparison.fixtures";
import type { OffersLoader } from "./ElectricityTariffComparisonComp";
import AllowanceCalculatorComp from "./AllowanceCalculatorComp";
import ApplianceCostCalculatorComp from "./ApplianceCostCalculatorComp";
import BorrowingCapacityCalculatorComp from "./BorrowingCapacityCalculatorComp";
import BrokerFeesComp from "./BrokerFeesComp";
import BuyVsRentCalculatorComp from "./BuyVsRentCalculatorComp";
import CarLoanCalculatorComp from "./CarLoanCalculatorComp";
import CategoryBRegimeCalculatorComp from "./CategoryBRegimeCalculatorComp";
import ChildcareCalculatorComp from "./ChildcareCalculatorComp";
import CompoundInterestCalculatorComp from "./CompoundInterestCalculatorComp";
import CryptoTaxCalculatorComp from "./CryptoTaxCalculatorComp";
import DebtToIncomeCalculatorComp from "./DebtToIncomeCalculatorComp";
import DepositRateIndexComp from "./DepositRateIndexComp";
import DismissalCompensationCalculatorComp from "./DismissalCompensationCalculatorComp";
import DividendIncomeCalculatorComp from "./DividendIncomeCalculatorComp";
import EarlyRepaymentCalculatorComp from "./EarlyRepaymentCalculatorComp";
import ElectricVsFuelCalculatorComp from "./ElectricVsFuelCalculatorComp";
import ElectricityIndexComp from "./ElectricityIndexComp";
import ElectricityTariffComparisonComp from "./ElectricityTariffComparisonComp";
import EmergencyFundCalculatorComp from "./EmergencyFundCalculatorComp";
import EuriborCalculatorComp from "./EuriborCalculatorComp";
import FamilyAllowanceCalculatorComp from "./FamilyAllowanceCalculatorComp";
import FinancialInsuranceComp from "./FinancialInsuranceComp";
import FireCalculatorComp from "./FireCalculatorComp";
import FreeBankAccountsComp from "./FreeBankAccountsComp";
import FuelPricesComp from "./FuelPricesComp";
import GoldPriceComp from "./GoldPriceComp";
import HouseholdBudgetCalculatorComp from "./HouseholdBudgetCalculatorComp";
import InflationCalculatorComp from "./InflationCalculatorComp";
import InvestmentReturnCalculatorComp from "./InvestmentReturnCalculatorComp";
import InvestmentTaxCalculatorComp from "./InvestmentTaxCalculatorComp";
import InvestorProfileQuiz from "./InvestorProfileQuiz";
import IrsAnnualCalculatorComp from "./IrsAnnualCalculatorComp";
import IsvCalculatorComp from "./IsvCalculatorComp";
import MortgageCalculatorComp from "./MortgageCalculatorComp";
import MortgageTransferCalculatorComp from "./MortgageTransferCalculatorComp";
import NetSalaryCalculatorComp from "./NetSalaryCalculatorComp";
import NetWorthCalculatorComp from "./NetWorthCalculatorComp";
import ParentalLeaveCalculatorComp from "./ParentalLeaveCalculatorComp";
import PersonalLoanCalculatorComp from "./PersonalLoanCalculatorComp";
import Porta65CalculatorComp from "./Porta65CalculatorComp";
import PprComparisonComp from "./PprComparisonComp";
import PropertyCapitalGainsCalculatorComp from "./PropertyCapitalGainsCalculatorComp";
import PropertyTaxCalculatorComp from "./PropertyTaxCalculatorComp";
import PurchaseTaxesCalculatorComp from "./PurchaseTaxesCalculatorComp";
import RateRevisionCalculatorComp from "./RateRevisionCalculatorComp";
import RecibosVerdesCalculatorComp from "./RecibosVerdesCalculatorComp";
import RemuneratedAccountsComp from "./RemuneratedAccountsComp";
import RentUpdateCalculatorComp from "./RentUpdateCalculatorComp";
import RetirementDateCalculatorComp from "./RetirementDateCalculatorComp";
import SavingsCertificatesCalculatorComp from "./SavingsCertificatesCalculatorComp";
import SavingsGoalCalculatorComp from "./SavingsGoalCalculatorComp";
import SavingsRateCalculatorComp from "./SavingsRateCalculatorComp";
import SickPayCalculatorComp from "./SickPayCalculatorComp";
import Sp500HistoryCalculatorComp from "./Sp500HistoryCalculatorComp";
import StatePensionCalculatorComp from "./StatePensionCalculatorComp";
import TermDepositCalculatorComp from "./TermDepositCalculatorComp";
import TermDepositOffersComp from "./TermDepositOffersComp";
import TreasuryBondsCalculatorComp from "./TreasuryBondsCalculatorComp";
import TripCostCalculatorComp from "./TripCostCalculatorComp";
import UnemploymentBenefitCalculatorComp from "./UnemploymentBenefitCalculatorComp";
import VatExemptionCalculatorComp from "./VatExemptionCalculatorComp";
import VehicleTaxCalculatorComp from "./VehicleTaxCalculatorComp";
import WithholdingTablesComp from "./WithholdingTablesComp";
import YouthMortgageCalculatorComp from "./YouthMortgageCalculatorComp";

vi.mock("@/lib/gtm", () => ({ pushGtmEvent: () => {}, getPageType: () => "tools/test" }));

/**
 * Every tool shows one `ResultSaveCard` under its result, and only while the result is valid. Each
 * tool opens on a worked example, so the card is there on load. These tools' figures stay on the
 * page, so their card leads to signup; the ones that carry them into the app are in `HANDOFFS`.
 */
const TOOLS: Array<[string, ComponentType<{ locale: Lang }>]> = [
  ["ApplianceCostCalculatorComp", ApplianceCostCalculatorComp],
  ["BorrowingCapacityCalculatorComp", BorrowingCapacityCalculatorComp],
  ["BrokerFeesComp", BrokerFeesComp],
  ["BuyVsRentCalculatorComp", BuyVsRentCalculatorComp],
  ["CarLoanCalculatorComp", CarLoanCalculatorComp],
  ["CategoryBRegimeCalculatorComp", CategoryBRegimeCalculatorComp],
  ["ChildcareCalculatorComp", ChildcareCalculatorComp],
  ["CryptoTaxCalculatorComp", CryptoTaxCalculatorComp],
  ["DebtToIncomeCalculatorComp", DebtToIncomeCalculatorComp],
  ["DepositRateIndexComp", DepositRateIndexComp],
  ["DismissalCompensationCalculatorComp", DismissalCompensationCalculatorComp],
  ["DividendIncomeCalculatorComp", DividendIncomeCalculatorComp],
  ["ElectricVsFuelCalculatorComp", ElectricVsFuelCalculatorComp],
  ["ElectricityIndexComp", ElectricityIndexComp],
  ["EmergencyFundCalculatorComp", EmergencyFundCalculatorComp],
  ["EuriborCalculatorComp", EuriborCalculatorComp],
  ["FamilyAllowanceCalculatorComp", FamilyAllowanceCalculatorComp],
  ["FinancialInsuranceComp", FinancialInsuranceComp],
  ["FreeBankAccountsComp", FreeBankAccountsComp],
  ["FuelPricesComp", FuelPricesComp],
  ["GoldPriceComp", GoldPriceComp],
  ["HouseholdBudgetCalculatorComp", HouseholdBudgetCalculatorComp],
  ["InflationCalculatorComp", InflationCalculatorComp],
  ["InvestmentReturnCalculatorComp", InvestmentReturnCalculatorComp],
  ["InvestmentTaxCalculatorComp", InvestmentTaxCalculatorComp],
  ["IsvCalculatorComp", IsvCalculatorComp],
  ["MortgageTransferCalculatorComp", MortgageTransferCalculatorComp],
  ["NetWorthCalculatorComp", NetWorthCalculatorComp],
  ["ParentalLeaveCalculatorComp", ParentalLeaveCalculatorComp],
  ["PprComparisonComp", PprComparisonComp],
  ["PropertyCapitalGainsCalculatorComp", PropertyCapitalGainsCalculatorComp],
  ["RateRevisionCalculatorComp", RateRevisionCalculatorComp],
  ["RecibosVerdesCalculatorComp", RecibosVerdesCalculatorComp],
  ["RemuneratedAccountsComp", ({ locale }) => <RemuneratedAccountsComp locale={locale} builtIn="2027-01" />],
  ["RetirementDateCalculatorComp", RetirementDateCalculatorComp],
  ["SavingsCertificatesCalculatorComp", SavingsCertificatesCalculatorComp],
  ["SavingsRateCalculatorComp", SavingsRateCalculatorComp],
  ["SickPayCalculatorComp", SickPayCalculatorComp],
  ["Sp500HistoryCalculatorComp", Sp500HistoryCalculatorComp],
  ["StatePensionCalculatorComp", StatePensionCalculatorComp],
  ["TermDepositCalculatorComp", TermDepositCalculatorComp],
  ["TermDepositOffersComp", TermDepositOffersComp],
  ["TreasuryBondsCalculatorComp", TreasuryBondsCalculatorComp],
  ["TripCostCalculatorComp", TripCostCalculatorComp],
  ["UnemploymentBenefitCalculatorComp", UnemploymentBenefitCalculatorComp],
  ["VatExemptionCalculatorComp", VatExemptionCalculatorComp],
  ["VehicleTaxCalculatorComp", VehicleTaxCalculatorComp],
  ["WithholdingTablesComp", WithholdingTablesComp],
  ["YouthMortgageCalculatorComp", YouthMortgageCalculatorComp],
];

beforeAll(() => {
  // Recharts' ResponsiveContainer measures itself; jsdom has no layout to measure.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

afterEach(cleanup);

const cards = () => Array.from(document.querySelectorAll<HTMLElement>("[data-result-card]"));
const signupLinks = () => Array.from(document.querySelectorAll<HTMLAnchorElement>("[data-result-card=signup] a"));
const payloads = () =>
  Array.from(document.querySelectorAll<HTMLInputElement>("[data-result-card=handoff] input[name=payload]")).map(
    (input) => JSON.parse(input.value) as CalculatorHandoffPayload,
  );
/** What the page's one card sends: the item and income ids of a budget, or the preset of a goal. */
const carried = () => {
  expect(cards()).toHaveLength(1);
  return payloads().map((payload) =>
    payload.target === "goal"
      ? { source: payload.source, goal: payload.goal.presetKey }
      : { source: payload.source, budget: [...payload.items, ...(payload.incomes ?? [])].map(({ id }) => id) },
  );
};
/**
 * The last highlighted answer above the card, which is what a reader takes "this" to be: a ledger's,
 * the FIRE calculator's number or the month's cost of the first electricity offer (without its "/mo").
 */
const headline = () => {
  const card = cards()[0]!;
  const above = Array.from(document.querySelectorAll(".calculator-result dd.text-primary, td.text-primary, p.text-primary")).filter(
    (value) => card.compareDocumentPosition(value) & Node.DOCUMENT_POSITION_PRECEDING,
  );
  return above.at(-1)?.firstChild?.textContent;
};
const money = (locale: Lang, amount: number) => formatMoney(locale, amount, { decimals: 2 });
const amountOf = (payload: CalculatorHandoffPayload | undefined, id: string) => {
  if (payload?.target !== "budget") throw new Error("not a budget");
  return [...payload.items, ...(payload.incomes ?? [])].find((item) => item.id === id)!.amount;
};
const goalOf = (payload: CalculatorHandoffPayload | undefined) => {
  if (payload?.target !== "goal") throw new Error("not a goal");
  return payload.goal;
};
/** Porta 65's "Rent left for you", under the highlighted grant. */
const rentLeft = () => document.querySelector("#porta65-outOfPocket")?.textContent;
/** The early repayment's new instalment, in the first of its two outcomes. */
const newInstalment = () => document.querySelector(".font-mono.text-2xl")?.textContent;
const type = (selector: string, value: string) =>
  fireEvent.change(document.querySelector(selector)!, { target: { value } });

/** The result's live region reads the figures out; the card's line and button stay out of it. */
const expectOutsideLiveRegion = () => {
  for (const card of cards()) expect(card.closest("[aria-live]")).toBeNull();
};

describe.each(TOOLS)("%s", (_name, Tool) => {
  it("shows one card under its worked example's result, leading to signup", async () => {
    render(<Tool locale="pt" />);
    await waitFor(() => expect(signupLinks()).toHaveLength(1));
    expect(cards()).toHaveLength(1);
    expect(signupLinks()[0]?.getAttribute("href")).toBe("https://app.wonder.money/pt/auth/signup");
    expectOutsideLiveRegion();
  });
});

/**
 * The comparator loads ERSE's whole offer list (a large module, imported on demand) and ranks it,
 * which can take seconds on a busy CI runner. Its case uses the comparator tests' small fixture
 * list instead, and waits for the ranked list itself rather than a fixed delay.
 */
const loadFixtureOffers: OffersLoader = async () => ({
  ELECTRICITY_OFFERS: FIXTURE_OFFERS,
  ELECTRICITY_OFFERS_SOURCE: {
    name: "ERSE",
    url: "https://simuladorprecos.erse.pt/",
    exportFile: "fixture.zip",
    exportedOn: "2026-11-17",
    fetchedOn: "2026-11-20",
    offerCount: FIXTURE_OFFERS.length,
    supplierCount: new Set(FIXTURE_OFFERS.map((offer) => offer.supplier)).size,
    version: 1,
  },
});

type Payload = CalculatorHandoffPayload | undefined;

/**
 * The tools whose card carries the result into the app: what its worked example sends, and the sent
 * amount that is the answer above the card, so a card never offers to save a figure it does not send.
 */
const HANDOFFS: Array<
  [
    string,
    ReactElement,
    { source: string; goal: string } | { source: string; budget: string[] },
    (sent: Payload) => number,
    /**
     * `decimals` the answer is shown with (2 when left out); `prepare` sets the case up; `shown` finds
     * the answer on a page whose highlighted figure is another one, which the card's line must name.
     */
    { decimals?: number; prepare?: () => unknown; shown?: () => string | null | undefined }?,
  ]
> = [
  [
    "christmas allowance",
    <AllowanceCalculatorComp locale="pt" kind="christmas" />,
    { source: "toolChristmasAllowance", goal: "christmas_allowance" },
    (sent) => goalOf(sent).targetAmount,
  ],
  [
    "holiday allowance",
    <AllowanceCalculatorComp locale="pt" kind="holiday" />,
    { source: "toolHolidayAllowance", goal: "holiday_allowance" },
    (sent) => goalOf(sent).targetAmount,
  ],
  [
    "christmas allowance in twelfths",
    <AllowanceCalculatorComp locale="pt" kind="christmas" />,
    { source: "toolChristmasAllowance", goal: "christmas_allowance" },
    (sent) => goalOf(sent).monthlyContributionTarget!,
    { prepare: () => type("#christmasAllowance-mode", "twelfths") },
  ],
  [
    "holiday allowance in twelfths",
    <AllowanceCalculatorComp locale="pt" kind="holiday" />,
    { source: "toolHolidayAllowance", goal: "holiday_allowance" },
    (sent) => goalOf(sent).monthlyContributionTarget!,
    { prepare: () => type("#holidayAllowance-mode", "twelfths") },
  ],
  [
    "annual IRS",
    <IrsAnnualCalculatorComp locale="pt" />,
    { source: "toolIrsAnnual", goal: "irs_refund" },
    (sent) => goalOf(sent).targetAmount,
  ],
  [
    "FIRE",
    <FireCalculatorComp locale="pt" />,
    { source: "pageFireCalculator", goal: "financial_independence" },
    (sent) => goalOf(sent).targetAmount,
    { decimals: 0 },
  ],
  [
    "compound interest",
    <CompoundInterestCalculatorComp locale="pt" />,
    { source: "toolCompoundInterest", goal: "investment_goal" },
    (sent) => goalOf(sent).targetAmount,
    { decimals: 0 },
  ],
  [
    "electricity tariff",
    <ElectricityTariffComparisonComp locale="pt" loadOffers={loadFixtureOffers} />,
    { source: "toolElectricityTariffComparison", budget: ["electricity"] },
    (sent) => amountOf(sent, "electricity"),
    { prepare: () => waitFor(() => expect(cards()).toHaveLength(1)) },
  ],
  [
    "Porta 65",
    <Porta65CalculatorComp locale="pt" />,
    { source: "toolPorta65", budget: ["rent_to_pay"] },
    (sent) => amountOf(sent, "rent_to_pay"),
    { shown: () => rentLeft() },
  ],
  [
    "Porta 65, with no grant",
    <Porta65CalculatorComp locale="pt" />,
    { source: "toolPorta65", budget: ["rent_to_pay"] },
    (sent) => amountOf(sent, "rent_to_pay"),
    { prepare: () => type("#porta65-applicantAge", "50"), shown: () => rentLeft() },
  ],
  [
    "early repayment",
    <EarlyRepaymentCalculatorComp locale="pt" />,
    { source: "toolEarlyRepayment", budget: ["loan_payment"] },
    (sent) => amountOf(sent, "loan_payment"),
    { shown: () => newInstalment() },
  ],
  [
    "personal loan",
    <PersonalLoanCalculatorComp locale="pt" />,
    { source: "toolPersonalLoan", budget: ["loan_payment"] },
    (sent) => amountOf(sent, "loan_payment"),
  ],
  [
    "mortgage",
    <MortgageCalculatorComp locale="pt" />,
    { source: "toolMortgage", budget: ["mortgage_payment"] },
    (sent) => amountOf(sent, "mortgage_payment"),
  ],
  [
    "net salary",
    <NetSalaryCalculatorComp locale="pt" />,
    { source: "toolNetSalary", budget: ["net_salary", "salary_allowances"] },
    (sent) => amountOf(sent, "net_salary"),
  ],
  [
    "property tax",
    <PropertyTaxCalculatorComp locale="pt" />,
    { source: "toolPropertyTax", budget: ["property_tax"] },
    (sent) => amountOf(sent, "property_tax"),
  ],
  [
    "purchase taxes",
    <PurchaseTaxesCalculatorComp locale="pt" />,
    { source: "toolPurchaseTaxes", goal: "home_purchase_cash" },
    (sent) => goalOf(sent).targetAmount,
  ],
  [
    "rent update",
    <RentUpdateCalculatorComp locale="pt" />,
    { source: "toolRentUpdate", budget: ["monthly_rent"] },
    (sent) => amountOf(sent, "monthly_rent"),
  ],
  [
    "savings goal",
    <SavingsGoalCalculatorComp locale="pt" />,
    { source: "toolSavingsGoal", goal: "savings_goal" },
    (sent) => goalOf(sent).monthlyContributionTarget!,
  ],
];

describe.each(HANDOFFS)("the %s calculator", (_name, tool, sent, answer, { decimals = 2, prepare, shown } = {}) => {
  it("shows one card that carries the answer above it into the app", async () => {
    render(tool);
    await prepare?.();
    expect(carried()).toEqual([sent]);
    const amount = formatMoney("pt", answer(payloads()[0]), { decimals });
    expect(shown ? shown() : headline()).toBe(amount);
    if (shown) expect(cards()[0]!.textContent).toContain(amount);
    expectOutsideLiveRegion();
  });

  it("shows no card while its fields are empty", async () => {
    const user = userEvent.setup();
    render(tool);
    await prepare?.();
    for (const field of screen.getAllByRole("spinbutton") as HTMLInputElement[]) {
      if (field.isConnected && !field.disabled) await user.clear(field);
    }
    expect(cards()).toHaveLength(0);
  });
});

describe("the annual IRS card follows the settlement", () => {
  const REFUND_LINE = "Save this refund as a goal in WonderMoney, ready for when it arrives.";
  const PAYABLE = { source: "toolIrsAnnual", budget: ["irs_payable", "irs_rent", "irs_health", "irs_education"] };
  const REFUND = { source: "toolIrsAnnual", goal: "irs_refund" };
  const settled = (outcome: ReturnType<typeof computeIrsAnnual>) => {
    if (!outcome.ok) throw new Error("example");
    return outcome.result;
  };
  const compared = (input: typeof IRS_ANNUAL_COUPLE_EXAMPLE) => {
    const outcome = computeIrsAnnualCouple(input);
    if (!outcome.ok) throw new Error("couple example");
    return outcome.comparison;
  };
  const renderCouple = () => {
    render(<IrsAnnualCalculatorComp locale="en" />);
    fireEvent.click(screen.getByRole("radio", { name: /Two people/ }));
  };
  const withheld = (index: number, value: number) =>
    fireEvent.change(screen.getAllByRole("spinbutton", { name: "IRS withheld during the year" })[index]!, {
      target: { value: String(value) },
    });

  it("a refund: the refund as a goal, never the expenses alone", () => {
    render(<IrsAnnualCalculatorComp locale="en" />);
    const { balanceCents } = settled(computeIrsAnnual(IRS_ANNUAL_EXAMPLE));
    expect(balanceCents).toBeLessThan(0);
    expect(carried()).toEqual([REFUND]);
    expect(goalOf(payloads()[0]).targetAmount).toBe(-balanceCents / 100);
    expect(screen.getByText(REFUND_LINE)).toBeTruthy();
  });

  it("tax to pay: the budget with the tax in it", () => {
    render(<IrsAnnualCalculatorComp locale="en" />);
    withheld(0, 0);
    const { balanceCents } = settled(computeIrsAnnual({ ...IRS_ANNUAL_EXAMPLE, withholding: 0 }));
    expect(balanceCents).toBeGreaterThan(0);
    expect(carried()).toEqual([PAYABLE]);
    expect(amountOf(payloads()[0], "irs_payable")).toBe(balanceCents / 100);
    expect(headline()).toBe(money("en", balanceCents / 100));
  });

  it("nothing either way: no offer to save, though there are expenses", () => {
    render(<IrsAnnualCalculatorComp locale="en" />);
    withheld(0, settled(computeIrsAnnual(IRS_ANNUAL_EXAMPLE)).taxCents / 100);
    expect(headline()).toBe(money("en", 0));
    expect(carried()).toEqual([]);
    expect(signupLinks()).toHaveLength(1);
  });

  it("a couple better off together: the joint return's refund", () => {
    renderCouple();
    const { cheapest, joint } = compared(IRS_ANNUAL_COUPLE_EXAMPLE);
    expect(cheapest).toBe("joint");
    expect(joint!.balanceCents).toBeLessThan(0);
    expect(carried()).toEqual([REFUND]);
    expect(goalOf(payloads()[0]).targetAmount).toBe(-joint!.balanceCents / 100);
  });

  it("a couple with tax to pay: the joint return's tax", () => {
    renderCouple();
    withheld(0, 0);
    withheld(1, 0);
    const [first, second] = IRS_ANNUAL_COUPLE_EXAMPLE.holders;
    const { cheapest, joint } = compared({
      ...IRS_ANNUAL_COUPLE_EXAMPLE,
      holders: [{ ...first, withholding: 0 }, { ...second, withholding: 0 }],
    });
    expect(cheapest).toBe("joint");
    expect(carried()).toEqual([PAYABLE]);
    expect(amountOf(payloads()[0], "irs_payable")).toBe(joint!.balanceCents / 100);
  });

  it("a couple with no joint return: the two returns' settlement added up", () => {
    renderCouple();
    fireEvent.change(screen.getByRole("combobox", { name: "Situation on 31 December" }), {
      target: { value: "separated" },
    });
    const { cheapest, totals } = compared({ ...IRS_ANNUAL_COUPLE_EXAMPLE, status: "separated" });
    expect(cheapest).toBeNull();
    const balance = totals.separate.balanceCents;
    expect(document.querySelector("#irsAnnual-separate-balance")?.textContent).toBe(
      money("en", Math.abs(balance) / 100),
    );
    expect(carried()).toEqual([balance < 0 ? REFUND : PAYABLE]);
    const sent = payloads()[0];
    expect(balance < 0 ? goalOf(sent).targetAmount : amountOf(sent, "irs_payable")).toBe(Math.abs(balance) / 100);
  });
});

describe("the other handoffs, away from their worked example", () => {
  it("the mortgage's fees go with its payment, and make up the monthly total", () => {
    render(<MortgageCalculatorComp locale="en" />);
    fireEvent.change(screen.getByRole("spinbutton", { name: /fees/i }), { target: { value: "65" } });
    expect(carried()).toEqual([{ source: "toolMortgage", budget: ["mortgage_payment", "mortgage_fees"] }]);
    const sent = payloads()[0];
    expect(headline()).toBe(money("en", amountOf(sent, "mortgage_payment") + amountOf(sent, "mortgage_fees")));
  });

  it("a cash purchase saves the cash total", () => {
    render(<PurchaseTaxesCalculatorComp locale="en" />);
    fireEvent.click(document.querySelector("#purchaseTaxes-cashPurchase")!);
    expect(carried()).toEqual([{ source: "toolPurchaseTaxes", goal: "home_purchase_cash" }]);
    expect(headline()).toBe(money("en", goalOf(payloads()[0]).targetAmount));
  });

  it("the savings goal's final amount is the goal it saves", () => {
    render(<SavingsGoalCalculatorComp locale="en" />);
    fireEvent.click(screen.getByRole("radio", { name: "Final amount" }));
    expect(headline()).toBe(money("en", goalOf(payloads()[0]).targetAmount));
  });

  it("the savings goal's time is the period it saves", () => {
    render(<SavingsGoalCalculatorComp locale="en" />);
    fireEvent.click(screen.getByRole("radio", { name: "Time to the goal" }));
    const months = goalOf(payloads()[0]).targetMonths!;
    expect(headline()).toBe(`${Math.floor(months / 12)} years and ${months % 12} months`);
  });
});

describe("the FIRE goal", () => {
  const expectPlainCard = () => {
    expect(carried()).toEqual([]);
    expect(signupLinks()).toHaveLength(1);
  };

  it("is the number shown, to the euro, and the monthly amount typed", () => {
    render(<FireCalculatorComp locale="en" />);
    expect(goalOf(payloads()[0])).toEqual({
      presetKey: "financial_independence",
      targetAmount: 600000,
      monthlyContributionTarget: 800,
    });
    type("#fireWithdrawalRate", "3.5");
    type("#fireMonthlyContribution", "812.5");
    expect(goalOf(payloads()[0])).toMatchObject({ targetAmount: 685714, monthlyContributionTarget: 812.5 });
    expect(headline()).toBe("€685,714");
  });

  it("is not offered once the number is covered, or while the plan never gets there", () => {
    render(<FireCalculatorComp locale="en" />);
    type("#fireCurrentAssets", "600000");
    expectPlainCard();
    type("#fireCurrentAssets", "0");
    type("#fireMonthlyContribution", "0");
    expectPlainCard();
  });

  it("has no card at all without a rate", () => {
    render(<FireCalculatorComp locale="en" />);
    type("#fireRealReturn", "");
    expect(cards()).toHaveLength(0);
  });
});

describe("the compound interest goal", () => {
  it("is the nominal final value, with the monthly amount and the period typed", () => {
    render(<CompoundInterestCalculatorComp locale="en" />);
    type("#monthly", "212.5");
    type("#years", "12");
    const sent = goalOf(payloads()[0]);
    expect(sent).toMatchObject({ presetKey: "investment_goal", monthlyContributionTarget: 212.5, targetMonths: 144 });
    expect(headline()).toBe(formatMoney("en", sent.targetAmount));
    expect(
      screen.getByText(`Save ${formatMoney("en", sent.targetAmount)} as a goal in WonderMoney and follow it each month.`),
    ).toBeTruthy();
    // Inflation restates the value in today's money beside it; the target stays the nominal one.
    type("#inflation", "9");
    expect(goalOf(payloads()[0])).toEqual(sent);
  });

  it("leaves the period out when nothing goes in each month", () => {
    render(<CompoundInterestCalculatorComp locale="en" />);
    type("#monthly", "0");
    const sent = goalOf(payloads()[0]);
    expect(Object.keys(sent)).toEqual(["presetKey", "targetAmount"]);
    expect(headline()).toBe(formatMoney("en", sent.targetAmount));
  });

  it("is not offered for a value above the app's limit, nor shown without a period or a rate", () => {
    render(<CompoundInterestCalculatorComp locale="en" />);
    type("#principal", "999999999");
    expect(carried()).toEqual([]);
    expect(signupLinks()).toHaveLength(1);
    type("#principal", "10000");
    for (const [field, value] of [["#years", "0"], ["#years", ""], ["#rate", ""]] as const) {
      type(field, value);
      expect(cards()).toHaveLength(0);
      type("#years", "20");
    }
  });
});

describe("the electricity budget line", () => {
  const renderOffers = async () => {
    render(<ElectricityTariffComparisonComp locale="en" loadOffers={loadFixtureOffers} />);
    expect(cards()).toHaveLength(0);
    await screen.findByRole("list", { name: "Offers, cheapest first" });
  };
  const expectFirstOffer = () => {
    const amount = amountOf(payloads()[0], "electricity");
    expect(headline()).toBe(money("en", amount));
    expect(
      screen.getByText(
        `Put ${money("en", amount)} a month for electricity in a WonderMoney budget: the cost of the cheapest offer listed.`,
      ),
    ).toBeTruthy();
    return amount;
  };

  it("is the first offer's month, named in the card, and follows the list's settings", async () => {
    await renderOffers();
    const before = expectFirstOffer();
    type("#tariff-bill", "90");
    expect(expectFirstOffer()).toBeGreaterThan(before);
  });

  it.each(["firstYear", "laterYears"])("is the cheapest offer the filters leave, with the list by %s", async (sort) => {
    await renderOffers();
    // A new client's discount makes the two orders differ.
    fireEvent.click(document.querySelector("#tariff-newclient")!);
    type("#tariff-sort", sort);
    const months = () =>
      [...screen.getByRole("list", { name: "Offers, cheapest first" }).children].map((row) =>
        Number(row.querySelector("p.font-mono")!.firstChild!.textContent!.replace(/[€,]/g, "")),
      );
    const all = expectFirstOffer();
    expect(all).toBe(Math.min(...months()));
    // Fewer offers left: still the cheapest of them.
    fireEvent.click(screen.getByRole("checkbox", { name: /renewable/i }));
    expect(months().length).toBeGreaterThan(0);
    expect(expectFirstOffer()).toBe(Math.min(...months()));
  });

  it("is the visitor's own tariff once it costs less than every offer", async () => {
    await renderOffers();
    const before = amountOf(payloads()[0], "electricity");
    const own = (power: string, energy: string) => {
      type("#tariff-mine-power", power);
      type("#tariff-mine-energy-0", energy);
    };
    fireEvent.click(screen.getByRole("checkbox", { name: "Use my prices" }));
    own("0.9", "0.9");
    expect(expectFirstOffer()).toBe(before);
    own("0.01", "0.01");
    expect(carried()).toEqual([{ source: "toolElectricityTariffComparison", budget: ["electricity"] }]);
    const amount = amountOf(payloads()[0], "electricity");
    expect(amount).toBeLessThan(before);
    expect(
      screen.getByText(`Put ${money("en", amount)} a month for electricity in a WonderMoney budget: what you pay today.`),
    ).toBeTruthy();
    expect(screen.getByText("No offer in the list costs less than your tariff.")).toBeTruthy();
    // Its year is the one the page shows for it.
    const year = Number(
      screen.getByRole("heading", { name: "Your tariff on this consumption" }).nextElementSibling!.textContent!.replace(/[€,]/g, ""),
    );
    expect(amount).toBeCloseTo(year / 12, 2);
  });

  it("shows no card when no offer is left or the bill is not valid", async () => {
    await renderOffers();
    type("#tariff-bill", "1");
    expect(cards()).toHaveLength(0);
  });
});

/** The one budget line sent and the card's line, for a page in English. */
const expectBudgetLine = (id: string, line: (amount: string) => string) => {
  const amount = amountOf(payloads()[0], id);
  expect(cards()).toHaveLength(1);
  expect(screen.getByText(line(money("en", amount)))).toBeTruthy();
  return amount;
};
const expectLoansCard = () => {
  expect(carried()).toEqual([]);
  expect(screen.getByText(getTranslations("en")("tools.resultCard.signup.loans"))).toBeTruthy();
};

describe("the Porta 65 budget line", () => {
  it("is the rent the estimated grant leaves, and never the grant as an income", () => {
    render(<Porta65CalculatorComp locale="en" />);
    const amount = expectBudgetLine(
      "rent_to_pay",
      (rent) => `Put ${rent} a month for rent in a WonderMoney budget: what the estimated grant leaves you to pay.`,
    );
    const grant = Number(document.querySelector("#porta65-subsidy")!.textContent!.replace(/[€,]/g, ""));
    expect(grant).toBeGreaterThan(0);
    expect(amount + grant).toBe(900);
    expect(payloads()[0]).not.toHaveProperty("incomes");
  });

  it("is the whole rent, and says so, when there is no grant", () => {
    render(<Porta65CalculatorComp locale="en" />);
    type("#porta65-applicantAge", "50");
    type("#porta65-rent", "812.35");
    expect(headline()).toBe(money("en", 0));
    expect(
      expectBudgetLine(
        "rent_to_pay",
        (rent) => `Put ${rent} a month for rent in a WonderMoney budget: the whole rent, with no grant.`,
      ),
    ).toBe(812.35);
  });

  it("has no card without a rent", () => {
    render(<Porta65CalculatorComp locale="en" />);
    type("#porta65-rent", "0");
    expect(cards()).toHaveLength(0);
  });
});

describe("the early repayment budget line", () => {
  const show = (outcome: string) => fireEvent.click(screen.getByRole("button", { name: outcome }));
  const expectNewInstalment = () => {
    const amount = expectBudgetLine(
      "loan_payment",
      (payment) => `Put ${payment} a month for the loan in a WonderMoney budget: the new payment if you keep the term.`,
    );
    expect(newInstalment()).toBe(money("en", amount));
    return amount;
  };

  it("is the lower instalment, beside the shorter term or alone, and never the repayment or its fee", () => {
    render(<EarlyRepaymentCalculatorComp locale="en" />);
    type("#earlyRepaymentFee", "0.5");
    const amount = expectNewInstalment();
    expect(carried()).toEqual([{ source: "toolEarlyRepayment", budget: ["loan_payment"] }]);
    show("Lower payment");
    expect(expectNewInstalment()).toBe(amount);
    type("#earlyRepaymentAmount", "40000");
    expect(expectNewInstalment()).toBeLessThan(amount);
  });

  it("is not offered with the shorter term alone, where the instalment stays the same", () => {
    render(<EarlyRepaymentCalculatorComp locale="en" />);
    show("Shorter term");
    expectLoansCard();
  });

  it("is not offered when nothing is repaid, the loan is cleared, or one payment is left", () => {
    render(<EarlyRepaymentCalculatorComp locale="en" />);
    // Nothing, a cent that moves no instalment, all of it, and all but a last payment.
    for (const repayment of ["0", "0.01", "150000", "149990"]) {
      type("#earlyRepaymentAmount", repayment);
      expectLoansCard();
    }
    type("#earlyRepaymentAmount", "20000");
    expectNewInstalment();
    type("#earlyRepaymentTermYears", "0");
    type("#earlyRepaymentTermMonths", "1");
    expectLoansCard();
  });
});

describe("the personal loan budget line", () => {
  const expectLoan = () => {
    const amount = expectBudgetLine(
      "loan_payment",
      (payment) => `Put ${payment} a month for the loan in a WonderMoney budget: the payment on the loan above.`,
    );
    expect(headline()).toBe(money("en", amount));
    return amount;
  };

  it("is the entered loan's payment, monthly fees included", () => {
    render(<PersonalLoanCalculatorComp locale="en" />);
    type("#personalLoan-monthlyFees", "0");
    const without = expectLoan();
    type("#personalLoan-monthlyFees", "7.5");
    expect(expectLoan()).toBeCloseTo(without + 7.5, 2);
  });

  it("stays the same whatever the offers compared below it", () => {
    render(<PersonalLoanCalculatorComp locale="en" />);
    const amount = expectLoan();
    type("#personalLoan-offer-1-rate", "1");
    type("#personalLoan-offer-2-rate", "0.5");
    expect(expectLoan()).toBe(amount);
  });
});

describe("an allowance in twelfths", () => {
  it("keeps the year's net as the goal's target beside the monthly twelfth", () => {
    render(<AllowanceCalculatorComp locale="en" kind="christmas" />);
    type("#christmasAllowance-mode", "twelfths");
    const { targetAmount, monthlyContributionTarget } = goalOf(payloads()[0]);
    expect(targetAmount).toBeCloseTo(monthlyContributionTarget! * 12, 2);
    expect(document.querySelector(".calculator-result")?.textContent).toContain(money("en", targetAmount));
  });
});

describe("a savings goal with nothing to save still shows one card", () => {
  const LINE = getTranslations("en")("tools.resultCard.signup.savings");
  const expectTopicCard = () => {
    expect(carried()).toEqual([]);
    expect(signupLinks()).toHaveLength(1);
    expect(screen.getByText(LINE)).toBeTruthy();
  };

  it("when the goal is never reached", () => {
    render(<SavingsGoalCalculatorComp locale="en" />);
    fireEvent.click(screen.getByRole("radio", { name: "Time to the goal" }));
    type("#savingsGoalMonthlyContribution", "0");
    type("#savingsGoalAnnualReturn", "0");
    expect(headline()).toBe("Not at this pace");
    expectTopicCard();
  });

  it("when it would take longer than the longest period", () => {
    render(<SavingsGoalCalculatorComp locale="en" />);
    fireEvent.click(screen.getByRole("radio", { name: "Time to the goal" }));
    type("#savingsGoalMonthlyContribution", "1");
    type("#savingsGoalAnnualReturn", "0");
    expect(headline()).toMatch(/^More than/);
    expectTopicCard();
  });

  it("when the balance passes the limit", () => {
    render(<SavingsGoalCalculatorComp locale="en" />);
    fireEvent.click(screen.getByRole("radio", { name: "Final amount" }));
    type("#savingsGoalStartingSavings", String(SAVINGS_GOAL_LIMITS.maxAmount));
    type("#savingsGoalYears", "50");
    type("#savingsGoalAnnualReturn", String(SAVINGS_GOAL_LIMITS.maxAnnualReturn));
    expect(headline()).toBe("—");
    expectTopicCard();
  });
});

describe("the card under a result", () => {
  it("waits for the investor profile quiz to have a result", () => {
    render(<InvestorProfileQuiz locale="en" />);
    expect(cards()).toHaveLength(0);
  });

  it.each([
    ["CarLoanCalculatorComp", CarLoanCalculatorComp],
    ["DividendIncomeCalculatorComp", DividendIncomeCalculatorComp],
    ["SavingsCertificatesCalculatorComp", SavingsCertificatesCalculatorComp],
    ["VatExemptionCalculatorComp", VatExemptionCalculatorComp],
    ["TermDepositCalculatorComp", TermDepositCalculatorComp],
  ] as const)("goes away from %s while its fields are empty", async (_name, Tool) => {
    const user = userEvent.setup();
    render(<Tool locale="en" />);
    expect(signupLinks()).toHaveLength(1);
    for (const field of screen.getAllByRole("spinbutton") as HTMLInputElement[]) await user.clear(field);
    expect(cards()).toHaveLength(0);
  });
});
