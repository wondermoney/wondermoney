import { describe, expect, it } from "vitest";
import {
  VAT_EXEMPTION,
  VAT_EXEMPTION_EXAMPLE,
  addWorkingDays,
  computeVatExemption,
  isPortugueseHoliday,
  openJanuarySwitch,
  type VatExemptionInput,
} from "./vatExemption";

const base: VatExemptionInput = {
  year: 2026,
  status: "exempt",
  previousTurnover: 10_000,
  currentTurnover: 12_000,
  domiciledInPortugal: true,
  exports: false,
  optedWithinFiveYears: false,
  restartedWithin12Months: false,
  ceasedLastYearOverThreshold: false,
};

function run(patch: Partial<VatExemptionInput>) {
  const calculation = computeVatExemption({ ...base, ...patch });
  if (!calculation.ok) throw new Error(JSON.stringify(calculation.errors));
  return calculation.result;
}

const statusOf = (result: ReturnType<typeof run>, id: string) =>
  result.conditions.find((condition) => condition.id === id)?.status;

describe("Portuguese working days", () => {
  it("knows the fixed and Easter-based national holidays", () => {
    expect(isPortugueseHoliday("2026-01-01")).toBe(true);
    expect(isPortugueseHoliday("2026-04-03")).toBe(true); // Good Friday 2026
    expect(isPortugueseHoliday("2026-06-04")).toBe(true); // Corpus Christi 2026
    expect(isPortugueseHoliday("2027-03-26")).toBe(true); // Good Friday 2027
    expect(isPortugueseHoliday("2026-10-05")).toBe(true);
    expect(isPortugueseHoliday("2026-02-17")).toBe(false); // Carnival is not a national holiday
    expect(isPortugueseHoliday("2026-01-02")).toBe(false);
  });

  // The three deadlines AT works out in Ofício-Circulado 25062/2025 (examples 5, 6 and 7).
  it.each([
    ["2025-12-31", "2026-01-22"],
    ["2025-10-02", "2025-10-23"],
    ["2025-08-18", "2025-09-08"],
    ["2026-12-31", "2027-01-22"],
    ["2027-12-31", "2028-01-21"],
  ])("counts 15 working days from %s to %s", (from, to) => {
    expect(addWorkingDays(from, 15)).toBe(to);
  });
});

describe("VAT exemption check (CIVA article 53)", () => {
  it("keeps the official thresholds in cents", () => {
    expect(VAT_EXEMPTION.thresholdCents).toBe(1_500_000);
    expect(VAT_EXEMPTION.ceilingCents).toBe(1_875_000);
    expect(VAT_EXEMPTION.ceilingCents).toBe(VAT_EXEMPTION.thresholdCents * (10_000 + VAT_EXEMPTION.toleranceBp) / 10_000);
  });

  it("works the page's example: exempt all of 2027, VAT from 1 January 2028", () => {
    const calculation = computeVatExemption(VAT_EXEMPTION_EXAMPLE);
    expect(calculation.ok).toBe(true);
    if (!calculation.ok) return;
    expect(calculation.result).toMatchObject({
      verdict: "exemptUntilYearEnd",
      thisYear: "exempt",
      nextYear: "normal",
      previousCents: 1_420_000,
      currentCents: 1_740_000,
      headroomThresholdCents: 0,
      headroomCeilingCents: 135_000,
    });
    expect(calculation.result.steps).toEqual([
      { id: "chargeFromJanuary", date: "2028-01-01" },
      { id: "declareByDeadline", date: "2028-01-21" },
    ]);
  });

  describe("already exempt", () => {
    it("stays exempt at exactly €15,000 in both years", () => {
      const result = run({ previousTurnover: 15_000, currentTurnover: 15_000 });
      expect(result).toMatchObject({ verdict: "exempt", thisYear: "exempt", nextYear: "exempt", headroomThresholdCents: 0, headroomCeilingCents: 375_000 });
      expect(statusOf(result, "previousYear")).toBe("met");
      expect(statusOf(result, "currentYear")).toBe("met");
      expect(result.steps).toEqual([{ id: "reviewYearEnd", date: "2026-12-31" }]);
    });

    it("loses the exemption from 1 January when last year passed €15,000 by one cent", () => {
      const result = run({ previousTurnover: 15_000.01, currentTurnover: 5_000 });
      expect(result).toMatchObject({ verdict: "lostFromJanuary", thisYear: "normal", nextYear: "normal" });
      expect(statusOf(result, "previousYear")).toBe("unmet");
      expect(result.steps).toEqual([
        { id: "chargeSinceJanuary", date: "2026-01-01" },
        { id: "declareSinceJanuary", date: "2026-01-22" },
      ]);
    });

    it("tolerates this year up to exactly €18,750 and moves to VAT the next year", () => {
      const result = run({ currentTurnover: 18_750 });
      expect(result).toMatchObject({ verdict: "exemptUntilYearEnd", thisYear: "exempt", nextYear: "normal", headroomCeilingCents: 0 });
      expect(statusOf(result, "currentYear")).toBe("warning");
    });

    it("loses the exemption at the invoice that takes the year above €18,750", () => {
      const result = run({ currentTurnover: 18_750.01 });
      expect(result).toMatchObject({ verdict: "lostDuringYear", thisYear: "partial", nextYear: "normal", headroomCeilingCents: 0 });
      expect(statusOf(result, "currentYear")).toBe("unmet");
      expect(result.steps).toEqual([
        { id: "chargeFromInvoice", date: null },
        { id: "declareAfterInvoice", date: null },
      ]);
    });

    it("leaves the exemption from the first export or related activity", () => {
      const result = run({ exports: true });
      expect(result).toMatchObject({ verdict: "exportExcluded", thisYear: "partial", nextYear: "normal" });
      expect(statusOf(result, "exports")).toBe("unmet");
      expect(result.steps.map((step) => step.id)).toEqual(["chargeFromExport", "declareAfterExport"]);
    });

    it("leaves taxpayers without a seat or domicile in Portugal out of scope", () => {
      const result = run({ domiciledInPortugal: false });
      expect(result).toMatchObject({ verdict: "outOfScope", thisYear: "unknown", nextYear: "unknown", steps: [] });
      expect(statusOf(result, "domicile")).toBe("unmet");
    });

    it("ignores the switching and restart answers that belong to other situations", () => {
      expect(run({ optedWithinFiveYears: true, restartedWithin12Months: true, ceasedLastYearOverThreshold: true }).verdict).toBe("exempt");
    });
  });

  describe("charging VAT under the normal regime", () => {
    it("can switch in the January after a year at or under €15,000", () => {
      const result = run({ status: "normal", previousTurnover: 40_000, currentTurnover: 15_000 });
      expect(result).toMatchObject({ verdict: "canSwitch", thisYear: "normal", nextYear: "canSwitch" });
      expect(result.steps).toEqual([
        { id: "switchWindowOpens", date: "2027-01-01" },
        { id: "switchWindowCloses", date: "2027-01-31" },
      ]);
    });

    it("has a switch open only in January of the year being checked, on the year before", () => {
      expect(openJanuarySwitch({ status: "normal", year: 2027 }, "2027-01")).toEqual({ previousYear: 2026, closes: "2027-01-31" });
      // The closing date is the one the check of that year gives.
      expect(run({ status: "normal", year: 2026 }).steps.at(-1)).toEqual({ id: "switchWindowCloses", date: "2027-01-31" });
      for (const month of ["2026-01", "2026-12", "2027-02", "2028-01"]) {
        expect(openJanuarySwitch({ status: "normal", year: 2027 }, month), month).toBeNull();
      }
      expect(openJanuarySwitch({ status: "normal", year: 2026 }, "2027-01")).toBeNull();
      // 2025 is outside the years the check covers.
      expect(openJanuarySwitch({ status: "normal", year: 2026 }, "2026-01")).toBeNull();
      expect(openJanuarySwitch({ status: "exempt", year: 2027 }, "2027-01")).toBeNull();
      expect(openJanuarySwitch({ status: "starting", year: 2027 }, "2027-01")).toBeNull();
    });

    it("stays in the normal regime above €15,000", () => {
      const result = run({ status: "normal", currentTurnover: 15_000.01 });
      expect(result).toMatchObject({ verdict: "staysNormal", thisYear: "normal", nextYear: "normal" });
      expect(result.steps).toEqual([{ id: "reviewYearEnd", date: "2026-12-31" }]);
    });

    it("keeps someone who opted for VAT less than five years ago in the regime", () => {
      const result = run({ status: "normal", currentTurnover: 3_000, optedWithinFiveYears: true });
      expect(result).toMatchObject({ verdict: "optionLocked", nextYear: "normal" });
      expect(statusOf(result, "option")).toBe("unmet");
    });

    it("cannot use the exemption while exporting", () => {
      expect(run({ status: "normal", currentTurnover: 3_000, exports: true }).verdict).toBe("staysNormal");
    });
  });

  describe("starting an activity", () => {
    it("uses the estimate up to 31 December without annualising it", () => {
      // AT example 2: €10,000 expected from July is exempt; the old rule would have doubled it.
      const result = run({ status: "starting", previousTurnover: 0, currentTurnover: 10_000 });
      expect(result).toMatchObject({ verdict: "startExempt", thisYear: "exempt", nextYear: "exempt", headroomThresholdCents: 500_000 });
      expect(statusOf(result, "estimate")).toBe("met");
    });

    it("starts in the normal regime when the estimate passes €15,000", () => {
      const result = run({ status: "starting", currentTurnover: 15_000.01 });
      expect(result).toMatchObject({ verdict: "startNormal", thisYear: "normal", nextYear: "normal" });
    });

    it.each(["restartedWithin12Months", "ceasedLastYearOverThreshold"] as const)("blocks the exemption on a restart (%s)", (field) => {
      const result = run({ status: "starting", currentTurnover: 2_000, [field]: true });
      expect(result).toMatchObject({ verdict: "restartBlocked", thisYear: "normal" });
      expect(statusOf(result, "restart")).toBe("unmet");
    });
  });

  it("returns field errors for missing, negative or huge amounts", () => {
    expect(computeVatExemption({ ...base, previousTurnover: Number.NaN })).toEqual({ ok: false, errors: { previousTurnover: "amount" } });
    expect(computeVatExemption({ ...base, currentTurnover: -1 })).toEqual({ ok: false, errors: { currentTurnover: "amount" } });
    expect(computeVatExemption({ ...base, currentTurnover: VAT_EXEMPTION.maxAmount + 1 })).toEqual({ ok: false, errors: { currentTurnover: "amount" } });
    expect(computeVatExemption({ ...base, year: 2024 })).toEqual({ ok: false, errors: { year: "year" } });
  });

  it("does not need last year's turnover when starting or charging VAT", () => {
    expect(computeVatExemption({ ...base, status: "starting", previousTurnover: Number.NaN }).ok).toBe(true);
    expect(computeVatExemption({ ...base, status: "normal", previousTurnover: Number.NaN }).ok).toBe(true);
  });

  it("rounds amounts to cents before comparing them", () => {
    expect(run({ currentTurnover: 15_000.004 }).verdict).toBe("exempt");
    expect(run({ currentTurnover: 15_000.005 }).verdict).toBe("exemptUntilYearEnd");
  });
});
