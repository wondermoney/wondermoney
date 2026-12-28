// @vitest-environment jsdom
import type { ComponentType, ReactElement } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Lang } from "@/lib/i18nLocale";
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
  ["CompoundInterestCalculatorComp", CompoundInterestCalculatorComp],
  ["CryptoTaxCalculatorComp", CryptoTaxCalculatorComp],
  ["DebtToIncomeCalculatorComp", DebtToIncomeCalculatorComp],
  ["DepositRateIndexComp", DepositRateIndexComp],
  ["DismissalCompensationCalculatorComp", DismissalCompensationCalculatorComp],
  ["DividendIncomeCalculatorComp", DividendIncomeCalculatorComp],
  ["EarlyRepaymentCalculatorComp", EarlyRepaymentCalculatorComp],
  ["ElectricVsFuelCalculatorComp", ElectricVsFuelCalculatorComp],
  ["ElectricityIndexComp", ElectricityIndexComp],
  ["EmergencyFundCalculatorComp", EmergencyFundCalculatorComp],
  ["EuriborCalculatorComp", EuriborCalculatorComp],
  ["FamilyAllowanceCalculatorComp", FamilyAllowanceCalculatorComp],
  ["FinancialInsuranceComp", FinancialInsuranceComp],
  ["FireCalculatorComp", FireCalculatorComp],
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
  ["PersonalLoanCalculatorComp", PersonalLoanCalculatorComp],
  ["Porta65CalculatorComp", Porta65CalculatorComp],
  ["PprComparisonComp", PprComparisonComp],
  ["PropertyCapitalGainsCalculatorComp", PropertyCapitalGainsCalculatorComp],
  ["RateRevisionCalculatorComp", RateRevisionCalculatorComp],
  ["RecibosVerdesCalculatorComp", RecibosVerdesCalculatorComp],
  ["RemuneratedAccountsComp", RemuneratedAccountsComp],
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
    (input) => JSON.parse(input.value) as { source: string; target: string },
  );

describe.each(TOOLS)("%s", (_name, Tool) => {
  it("shows one card under its worked example's result, leading to signup", async () => {
    render(<Tool locale="pt" />);
    await waitFor(() => expect(signupLinks()).toHaveLength(1));
    expect(cards()).toHaveLength(1);
    expect(signupLinks()[0]?.getAttribute("href")).toBe("https://app.wonder.money/pt/auth/signup");
  });
});

/** The tools whose card carries the result into the app: what the page's one button sends. */
const HANDOFFS: Array<[string, ReactElement, { source: string; target: string }]> = [
  ["christmas allowance", <AllowanceCalculatorComp locale="pt" kind="christmas" />, { source: "toolChristmasAllowance", target: "goal" }],
  ["holiday allowance", <AllowanceCalculatorComp locale="pt" kind="holiday" />, { source: "toolHolidayAllowance", target: "goal" }],
  ["annual IRS", <IrsAnnualCalculatorComp locale="pt" />, { source: "toolIrsAnnual", target: "budget" }],
  ["mortgage", <MortgageCalculatorComp locale="pt" />, { source: "toolMortgage", target: "budget" }],
  ["net salary", <NetSalaryCalculatorComp locale="pt" />, { source: "toolNetSalary", target: "budget" }],
  ["property tax", <PropertyTaxCalculatorComp locale="pt" />, { source: "toolPropertyTax", target: "budget" }],
  ["purchase taxes", <PurchaseTaxesCalculatorComp locale="pt" />, { source: "toolPurchaseTaxes", target: "goal" }],
  ["rent update", <RentUpdateCalculatorComp locale="pt" />, { source: "toolRentUpdate", target: "budget" }],
  ["savings goal", <SavingsGoalCalculatorComp locale="pt" />, { source: "toolSavingsGoal", target: "goal" }],
];

describe.each(HANDOFFS)("the %s calculator", (_name, tool, sent) => {
  it("shows one card that carries its worked example into the app", () => {
    render(tool);
    expect(cards()).toHaveLength(1);
    expect(payloads()).toMatchObject([sent]);
  });

  it("shows no card while its fields are empty", async () => {
    const user = userEvent.setup();
    render(tool);
    for (const field of screen.getAllByRole("spinbutton") as HTMLInputElement[]) {
      if (field.isConnected && !field.disabled) await user.clear(field);
    }
    expect(cards()).toHaveLength(0);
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

describe("ElectricityTariffComparisonComp", () => {
  it("shows one card under the ranked offers once they are loaded", async () => {
    render(<ElectricityTariffComparisonComp locale="en" loadOffers={loadFixtureOffers} />);
    expect(cards()).toHaveLength(0);
    await screen.findByRole("list", { name: "Offers, cheapest first" });
    expect(signupLinks()).toHaveLength(1);
    expect(signupLinks()[0]?.getAttribute("href")).toBe("https://app.wonder.money/en/auth/signup");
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
    ["PersonalLoanCalculatorComp", PersonalLoanCalculatorComp],
    ["TermDepositCalculatorComp", TermDepositCalculatorComp],
  ] as const)("goes away from %s while its fields are empty", async (_name, Tool) => {
    const user = userEvent.setup();
    render(<Tool locale="en" />);
    expect(signupLinks()).toHaveLength(1);
    for (const field of screen.getAllByRole("spinbutton") as HTMLInputElement[]) await user.clear(field);
    expect(cards()).toHaveLength(0);
  });
});
