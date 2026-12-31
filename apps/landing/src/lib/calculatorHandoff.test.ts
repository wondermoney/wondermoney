import { describe, expect, it } from "vitest";
import { appCalculatorHandoffUrl } from "./appLinks";
import {
  buildAllowanceGoalHandoff,
  buildCompoundInterestGoalHandoff,
  buildEarlyRepaymentBudgetHandoff,
  buildElectricityBudgetHandoff,
  buildFireGoalHandoff,
  buildHandoffAnalyticsPayload,
  buildIrsAnnualHandoffs,
  buildNetSalaryBudgetHandoff,
  buildPersonalLoanBudgetHandoff,
  buildPorta65BudgetHandoff,
  buildSavingsGoalHandoff,
  buildMortgageBudgetHandoff,
  buildPropertyTaxHandoffs,
  buildPurchaseTaxesGoalHandoff,
  buildRentUpdateBudgetHandoff,
  serializeCalculatorHandoff,
} from "./calculatorHandoff";
import { EXAMPLE_INPUTS, computeCompoundInterest } from "./calculators/compoundInterest";
import { EARLY_REPAYMENT_EXAMPLE, computeEarlyRepayment } from "./calculators/earlyRepayment";
import { FIRE_WORKED_EXAMPLE, calculateFire } from "./calculators/fire";
import { SUPPORTED_LANGS } from "./i18nLocale";

describe("calculatorHandoff builders", () => {
  it("builds a mortgage budget handoff with payment and optional monthly fees", () => {
    const withFees = buildMortgageBudgetHandoff("pt", {
      monthlyPayment: 843.214,
      monthlyTotal: 898.214,
    });
    expect(withFees).toEqual({
      version: 1,
      source: "toolMortgage",
      locale: "pt",
      target: "budget",
      currency: "EUR",
      items: [
        {
          id: "mortgage_payment",
          suggestedCategory: "MORTGAGE",
          amount: 843.21,
          recurrency: "MONTHLY",
        },
        {
          id: "mortgage_fees",
          suggestedCategory: "INSURANCE",
          amount: 55,
          recurrency: "MONTHLY",
        },
      ],
    });

    const withoutFees = buildMortgageBudgetHandoff("fr", {
      monthlyPayment: 700,
      monthlyTotal: 700,
    });
    expect(withoutFees?.locale).toBe("fr");
    expect(withoutFees?.items).toHaveLength(1);
    expect(withoutFees?.items[0]?.id).toBe("mortgage_payment");
  });

  it("opens the app in the page's language", () => {
    for (const locale of SUPPORTED_LANGS) {
      const handoff = buildMortgageBudgetHandoff(locale, { monthlyPayment: 700, monthlyTotal: 700 });
      expect(handoff?.locale, locale).toBe(locale);
    }
  });

  it("builds a rent update budget handoff", () => {
    const handoff = buildRentUpdateBudgetHandoff("es", {
      monthlyRentCents: 102160,
    });
    expect(handoff).toEqual({
      version: 1,
      source: "toolRentUpdate",
      locale: "es",
      target: "budget",
      currency: "EUR",
      items: [
        {
          id: "monthly_rent",
          suggestedCategory: "RENT_AND_MAINTENANCE",
          amount: 1021.6,
          recurrency: "MONTHLY",
        },
      ],
    });
    expect(buildRentUpdateBudgetHandoff("pt", { monthlyRentCents: 0 })).toBeNull();
  });

  it("builds property tax (IMI) budget and goal handoffs, returning nulls for zero tax", () => {
    const { budget, goal } = buildPropertyTaxHandoffs("pt", {
      annualTax: 360,
      monthlyProvision: 30,
    });
    expect(budget?.items).toEqual([
      {
        id: "property_tax",
        suggestedCategory: "TAXES_AND_GOVERNMENT_FEES",
        amount: 360,
        recurrency: "ANNUALLY",
      },
    ]);
    expect(goal?.goal).toEqual({
      presetKey: "property_tax",
      targetAmount: 360,
      monthlyContributionTarget: 30,
    });
    expect(buildPropertyTaxHandoffs("pt", { annualTax: 0, monthlyProvision: 0 })).toEqual({
      budget: null,
      goal: null,
    });
  });

  it("builds purchase taxes goal handoff using financed total or cash total", () => {
    const financed = buildPurchaseTaxesGoalHandoff("pt", {
      cashPurchase: false,
      totalFinanced: 48250.45,
      totalCash: 268250.45,
    });
    expect(financed?.goal).toEqual({
      presetKey: "home_purchase_cash",
      targetAmount: 48250.45,
    });

    const cash = buildPurchaseTaxesGoalHandoff("de", {
      cashPurchase: true,
      totalFinanced: 48250.45,
      totalCash: 268250.45,
    });
    expect(cash?.locale).toBe("de");
    expect(cash?.goal.targetAmount).toBe(268250.45);
  });

  it("builds annual IRS handoffs for payable tax, refunds, and deductible expenses", () => {
    const payable = buildIrsAnnualHandoffs("pt", {
      balanceCents: 120000,
      monthlyBalanceCents: 10000,
      annualRent: 9600,
      annualHealth: 600,
      annualEducation: 1200,
    });
    expect(payable.budget?.items).toEqual([
      {
        id: "irs_payable",
        suggestedCategory: "TAXES_AND_GOVERNMENT_FEES",
        amount: 1200,
        recurrency: "ANNUALLY",
      },
      {
        id: "irs_rent",
        suggestedCategory: "RENT_AND_MAINTENANCE",
        amount: 800,
        recurrency: "MONTHLY",
      },
      {
        id: "irs_health",
        suggestedCategory: "HEALTH",
        amount: 50,
        recurrency: "MONTHLY",
      },
      {
        id: "irs_education",
        suggestedCategory: "EDUCATION",
        amount: 100,
        recurrency: "MONTHLY",
      },
    ]);
    expect(payable.goal?.goal).toEqual({
      presetKey: "irs_payable",
      targetAmount: 1200,
      monthlyContributionTarget: 100,
    });

    const refund = buildIrsAnnualHandoffs("en", {
      balanceCents: -45050,
      monthlyBalanceCents: -3754,
      annualRent: 0,
      annualHealth: 0,
      annualEducation: 0,
    });
    // A refund is never proposed as a budget expense line item.
    expect(refund.budget).toBeNull();
    expect(refund.goal?.goal).toEqual({
      presetKey: "irs_refund",
      targetAmount: 450.5,
    });

    const settled = buildIrsAnnualHandoffs("en", {
      balanceCents: 0,
      monthlyBalanceCents: 0,
      annualRent: 0,
      annualHealth: 0,
      annualEducation: 0,
    });
    expect(settled).toEqual({ budget: null, goal: null });
  });

  it("builds a net salary budget handoff with the monthly net and, paid on their own, both allowances", () => {
    const fourteen = buildNetSalaryBudgetHandoff("pt", {
      monthly: { netCents: 123456 },
      allowancePayment: { netCents: 110001 },
    });
    expect(fourteen).toEqual({
      version: 1,
      source: "toolNetSalary",
      locale: "pt",
      target: "budget",
      currency: "EUR",
      items: [],
      incomes: [
        { id: "net_salary", amount: 1234.56, recurrency: "MONTHLY" },
        { id: "salary_allowances", amount: 2200.02, recurrency: "ANNUALLY" },
      ],
    });

    // In twelfths the allowances are already in the monthly pay.
    const twelfths = buildNetSalaryBudgetHandoff("de", { monthly: { netCents: 150000 }, allowancePayment: null });
    expect(twelfths?.locale).toBe("de");
    expect(twelfths?.incomes).toEqual([{ id: "net_salary", amount: 1500, recurrency: "MONTHLY" }]);

    expect(buildNetSalaryBudgetHandoff("pt", { monthly: { netCents: 0 }, allowancePayment: null })).toBeNull();
  });

  it("builds a goal from the Christmas or holiday allowance's net amount", () => {
    expect(buildAllowanceGoalHandoff("en", "christmas", { total: { netCents: 98765 }, twelfth: null })).toEqual({
      version: 1,
      source: "toolChristmasAllowance",
      locale: "en",
      target: "goal",
      currency: "EUR",
      goal: { presetKey: "christmas_allowance", targetAmount: 987.65 },
    });
    const holiday = buildAllowanceGoalHandoff("it", "holiday", { total: { netCents: 50000 }, twelfth: null });
    expect(holiday?.source).toBe("toolHolidayAllowance");
    expect(holiday?.goal.presetKey).toBe("holiday_allowance");
    expect(buildAllowanceGoalHandoff("pt", "holiday", { total: { netCents: 0 }, twelfth: null })).toBeNull();
  });

  it("carries an allowance paid in twelfths as the goal's monthly contribution", () => {
    const result = { total: { netCents: 98760 }, twelfth: { netCents: 8230 } };
    expect(buildAllowanceGoalHandoff("pt", "christmas", result)?.goal).toEqual({
      presetKey: "christmas_allowance",
      targetAmount: 987.6,
      monthlyContributionTarget: 82.3,
    });
    // A twelfth that rounds to nothing is no monthly amount to follow.
    expect(buildAllowanceGoalHandoff("pt", "christmas", { total: { netCents: 1 }, twelfth: { netCents: 0 } })).toBeNull();
  });

  it("builds a FIRE goal from the number shown and the monthly amount, only while the plan gets there", () => {
    const projected = calculateFire({ ...FIRE_WORKED_EXAMPLE, withdrawalRate: 3.5 });
    expect(buildFireGoalHandoff("de", projected)).toEqual({
      version: 1,
      source: "pageFireCalculator",
      locale: "de",
      target: "goal",
      currency: "EUR",
      goal: { presetKey: "financial_independence", targetAmount: 685714, monthlyContributionTarget: 800 },
    });
    // Growth alone gets there: no contribution to carry.
    expect(buildFireGoalHandoff("pt", calculateFire({ ...FIRE_WORKED_EXAMPLE, monthlyContribution: 0 }))?.goal)
      .toEqual({ presetKey: "financial_independence", targetAmount: 600000 });

    const none = {
      noSpending: { annualSpending: 0 },
      reached: { currentAssets: 600000 },
      unreachable: { currentAssets: 0, monthlyContribution: 0 },
      beyondHorizon: { currentAssets: 0, monthlyContribution: 1, realReturn: 0 },
    };
    for (const [status, change] of Object.entries(none)) {
      const result = calculateFire({ ...FIRE_WORKED_EXAMPLE, ...change });
      expect(result.status).toBe(status);
      expect(buildFireGoalHandoff("pt", result)).toBeNull();
    }
    // Amounts the app would refuse, or a contribution it would lose.
    for (const change of [{ annualSpending: 0.01 }, { annualSpending: 1e9, monthlyContribution: 1e8 }, { monthlyContribution: 2e9 }]) {
      const result = calculateFire({ ...FIRE_WORKED_EXAMPLE, currentAssets: 0, ...change });
      expect(result.status).toBe("projected");
      expect(buildFireGoalHandoff("pt", result)).toBeNull();
    }
  });

  it("builds an electricity budget line from a month's cost", () => {
    expect(buildElectricityBudgetHandoff("fr", 47.83)).toEqual({
      version: 1,
      source: "toolElectricityTariffComparison",
      locale: "fr",
      target: "budget",
      currency: "EUR",
      items: [{ id: "electricity", suggestedCategory: "ELECTRICITY", amount: 47.83, recurrency: "MONTHLY" }],
    });
    for (const none of [0, -3, Number.NaN]) expect(buildElectricityBudgetHandoff("pt", none)).toBeNull();
  });

  it("builds an investment goal from the compound interest result's nominal final value", () => {
    const example = computeCompoundInterest(EXAMPLE_INPUTS);
    expect(buildCompoundInterestGoalHandoff("it", example)).toEqual({
      version: 1,
      source: "toolCompoundInterest",
      locale: "it",
      target: "goal",
      currency: "EUR",
      goal: {
        presetKey: "investment_goal",
        targetAmount: example.nominal!.finalValue,
        monthlyContributionTarget: 200,
        targetMonths: 240,
      },
    });
    // From a date alone the app would ask for a monthly amount the plan does not have.
    const grown = computeCompoundInterest({ ...EXAMPLE_INPUTS, monthlyContribution: 0 });
    expect(buildCompoundInterestGoalHandoff("pt", grown)?.goal).toEqual({
      presetKey: "investment_goal",
      targetAmount: grown.nominal!.finalValue,
    });

    const none = {
      noPeriod: { years: 0 },
      nothingInvested: { principal: 0, monthlyContribution: 0 },
      incomplete: { annualRate: Number.NaN },
      tooLarge: { principal: 1e9, annualRate: 50, years: 60 },
      // Projected, but more than the app holds.
      ok: { principal: 1e9 },
    };
    for (const [status, change] of Object.entries(none)) {
      const result = computeCompoundInterest({ ...EXAMPLE_INPUTS, ...change });
      expect(result.status).toBe(status);
      expect(buildCompoundInterestGoalHandoff("pt", result)).toBeNull();
    }
  });

  it("builds a rent line from what Porta 65 leaves to pay, with nothing but that line", () => {
    expect(buildPorta65BudgetHandoff("de", { outOfPocketCents: 54_035 })).toEqual({
      version: 1,
      source: "toolPorta65",
      locale: "de",
      target: "budget",
      currency: "EUR",
      items: [
        { id: "rent_to_pay", suggestedCategory: "RENT_AND_MAINTENANCE", amount: 540.35, recurrency: "MONTHLY" },
      ],
    });
    expect(buildPorta65BudgetHandoff("pt", { outOfPocketCents: 0 })).toBeNull();
  });

  it("builds a loan line from the new instalment, only when the repayment lowers it", () => {
    const repay = (change: Partial<Record<keyof typeof EARLY_REPAYMENT_EXAMPLE, number>> = {}) => {
      const calculation = computeEarlyRepayment({ ...EARLY_REPAYMENT_EXAMPLE, ...change });
      if (!calculation.ok) throw new Error("example");
      return calculation.result;
    };
    const example = repay({ feePercent: 0.5 });
    expect(example.lowerPayment.monthlyPayment).toBeLessThan(example.original.monthlyPayment);
    expect(buildEarlyRepaymentBudgetHandoff("es", example)).toEqual({
      version: 1,
      source: "toolEarlyRepayment",
      locale: "es",
      target: "budget",
      currency: "EUR",
      items: [
        {
          id: "loan_payment",
          suggestedCategory: "LOAN",
          amount: example.lowerPayment.monthlyPayment,
          recurrency: "MONTHLY",
        },
      ],
    });
    // Nothing repaid, too little to move the instalment, cleared, all but cleared, one payment left.
    const none = [{ repayment: 0 }, { repayment: 0.01 }, { repayment: 150_000 }, { repayment: 149_990 }, { termYears: 0, termMonths: 1 }];
    for (const change of none) expect(buildEarlyRepaymentBudgetHandoff("pt", repay(change))).toBeNull();
  });

  it("builds a loan line from the personal loan's payment", () => {
    expect(buildPersonalLoanBudgetHandoff("it", { monthlyPayment: 205.27 })).toEqual({
      version: 1,
      source: "toolPersonalLoan",
      locale: "it",
      target: "budget",
      currency: "EUR",
      items: [{ id: "loan_payment", suggestedCategory: "LOAN", amount: 205.27, recurrency: "MONTHLY" }],
    });
  });

  it("builds a savings goal handoff only once the calculator reached an answer", () => {
    const solved = {
      status: "solved",
      solveFor: "contribution",
      goalAmount: 10000,
      finalBalance: 10000.4,
      monthlyContribution: 151.234,
      months: 60,
      balanceTooLarge: false,
    };
    expect(buildSavingsGoalHandoff("es", solved)).toEqual({
      version: 1,
      source: "toolSavingsGoal",
      locale: "es",
      target: "goal",
      currency: "EUR",
      goal: { presetKey: "savings_goal", targetAmount: 10000, monthlyContributionTarget: 151.23, targetMonths: 60 },
    });

    // Solving for the final amount, the goal is the balance reached.
    expect(buildSavingsGoalHandoff("pt", { ...solved, solveFor: "finalAmount", finalBalance: 12345.678 })?.goal)
      .toEqual({ presetKey: "savings_goal", targetAmount: 12345.68, monthlyContributionTarget: 151.23, targetMonths: 60 });

    // Growth alone: no contribution to carry.
    expect(buildSavingsGoalHandoff("pt", { ...solved, status: "growthAlone", monthlyContribution: 0 })?.goal)
      .toEqual({ presetKey: "savings_goal", targetAmount: 10000, targetMonths: 60 });

    expect(buildSavingsGoalHandoff("pt", { ...solved, status: "never", months: null })).toBeNull();
    expect(buildSavingsGoalHandoff("pt", { ...solved, status: "beyondHorizon", months: null })).toBeNull();
    expect(buildSavingsGoalHandoff("pt", { ...solved, solveFor: "finalAmount", balanceTooLarge: true })).toBeNull();
  });

  it("adds the page's landing source to the handoff event when it has one", () => {
    const goal = buildAllowanceGoalHandoff("pt", "christmas", { total: { netCents: 98765 }, twelfth: null })!;
    expect(buildHandoffAnalyticsPayload(goal, "tools/subsidio-de-natal", "toolChristmasAllowance")).toEqual({
      event: "calculator_handoff_started",
      tool: "christmas_allowance",
      target: "goal",
      page_type: "tools/subsidio-de-natal",
      landing_source: "toolChristmasAllowance",
    });
  });

  it("keeps personal amounts out of handoff URLs and analytics payloads", () => {
    const endpoint = new URL(appCalculatorHandoffUrl());
    expect(endpoint.origin).toBe("https://app.wonder.money");
    expect(endpoint.pathname).toBe("/api/calculator-handoff");
    expect(endpoint.search).toBe("");
    expect(endpoint.hash).toBe("");

    const { budget } = buildIrsAnnualHandoffs("pt", {
      balanceCents: 234567,
      monthlyBalanceCents: 19547,
      annualRent: 12000,
      annualHealth: 720,
      annualEducation: 0,
    });
    expect(budget).not.toBeNull();
    expect(serializeCalculatorHandoff(budget!)).toContain("2345.67");

    const analytics = buildHandoffAnalyticsPayload(budget!, "tools/irs-anual");
    expect(analytics).toEqual({
      event: "calculator_handoff_started",
      tool: "irs_annual",
      target: "budget",
      page_type: "tools/irs-anual",
    });
    const serializedAnalytics = JSON.stringify(analytics);
    expect(serializedAnalytics).not.toContain("2345");
    expect(serializedAnalytics).not.toContain("1000");
    expect(serializedAnalytics).not.toContain("60");
  });
});
