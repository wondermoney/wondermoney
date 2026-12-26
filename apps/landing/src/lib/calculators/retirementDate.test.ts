import { describe, expect, it } from "vitest";
import {
  BASE_LIFE_EXPECTANCY,
  LATEST_LIFE_EXPECTANCY,
  PUBLISHED_RETIREMENT_AGES,
  RETIREMENT_AGE_LAW,
} from "./data/retirementAges";
import {
  LAST_PUBLISHED_YEAR,
  PROJECTED_YEAR,
  addMonthsToBirth,
  computeRetirementDate,
  monthsFromLifeExpectancy,
  normalAgeFor,
  timeUntil,
} from "./retirementDate";

const age = (years: number, months: number) => years * 12 + months;

function ok(birth: string, today?: string) {
  const outcome = computeRetirementDate(birth, today);
  if (!outcome.ok) throw new Error(`Expected a result for ${birth}, got ${outcome.error}`);
  return outcome.result;
}

describe("the dated ages table", () => {
  it("has one row per year from 2014 to the last published year, in order", () => {
    expect(PUBLISHED_RETIREMENT_AGES.map((row) => row.year)).toEqual(
      Array.from({ length: LAST_PUBLISHED_YEAR - 2013 }, (_, index) => 2014 + index),
    );
    expect(LAST_PUBLISHED_YEAR).toBe(2028);
  });

  it("holds the ages the portarias set", () => {
    expect(Object.fromEntries(PUBLISHED_RETIREMENT_AGES.map((row) => [row.year, row.months]))).toEqual({
      2014: age(66, 0), 2015: age(66, 0), 2016: age(66, 2), 2017: age(66, 3), 2018: age(66, 4),
      2019: age(66, 5), 2020: age(66, 5), 2021: age(66, 6), 2022: age(66, 7), 2023: age(66, 4),
      2024: age(66, 4), 2025: age(66, 7), 2026: age(66, 9), 2027: age(66, 11), 2028: age(67, 0),
    });
    expect(PUBLISHED_RETIREMENT_AGES.find((row) => row.year === 2025)?.act).toBe("Portaria n.º 414/2023");
    expect(PUBLISHED_RETIREMENT_AGES.find((row) => row.year === 2026)?.act).toBe("Portaria n.º 358/2024/1");
    expect(PUBLISHED_RETIREMENT_AGES.find((row) => row.year === 2027)?.act).toBe("Portaria n.º 476/2025/1");
  });

  it("links every act and the law on the Diário da República, and the projection's figure on INE", () => {
    for (const row of PUBLISHED_RETIREMENT_AGES) {
      expect(row.url).toMatch(/^https:\/\/data\.dre\.pt\/eli\/port\/[0-9a-z-]+\/\d{4}\/\d{2}\/\d{2}\/p\/dre\/pt\/html$/);
      expect(row.url).toContain(row.published.replaceAll("-", "/"));
      const [number, year] = row.act.replace("Portaria n.º ", "").split("/");
      expect(row.url).toContain(`/port/${number.toLowerCase()}/${year}/`);
    }
    for (const url of Object.values(RETIREMENT_AGE_LAW)) expect(url).toMatch(/^https:\/\/(data\.dre\.pt|diariodarepublica\.pt)\//);
    expect(LATEST_LIFE_EXPECTANCY.url).toMatch(/^https:\/\/www\.ine\.pt\//);
  });

  it("reproduces every age the acts give with their own life expectancy figure", () => {
    const quoted = PUBLISHED_RETIREMENT_AGES.filter((row) => row.lifeExpectancy !== undefined);
    expect(quoted.map((row) => row.year)).toEqual([2021, 2026, 2027, 2028]);
    for (const row of quoted) expect(monthsFromLifeExpectancy(row.lifeExpectancy!)).toBe(row.months);
  });
});

describe("normalAgeFor", () => {
  it("reads published years from their portaria", () => {
    expect(normalAgeFor(2026)).toEqual(expect.objectContaining({
      year: 2026, months: age(66, 9), status: "portaria", basis: "portaria", act: "Portaria n.º 358/2024/1",
    }));
  });

  it("uses the published age when the portaria confirms the projection", () => {
    expect(PROJECTED_YEAR).toBe(LATEST_LIFE_EXPECTANCY.year + 2);
    // 8 × (20.29 − 18.84) = 11.6, rounded to 12 months: 67 years.
    expect(BASE_LIFE_EXPECTANCY.value).toBe(18.84);
    expect(LATEST_LIFE_EXPECTANCY.value).toBe(20.29);
    expect(normalAgeFor(2028)).toMatchObject({ year: 2028, months: age(67, 0), status: "portaria", act: "Portaria n.º 583/2026/1" });
  });

  it("holds the latest published age for later years, as an estimate", () => {
    expect(normalAgeFor(2029)).toEqual({ year: 2029, months: age(67, 0), status: "estimate", basis: "held" });
    expect(normalAgeFor(2060)).toEqual({ year: 2060, months: age(67, 0), status: "estimate", basis: "held" });
  });

  it("has no age before 2014", () => {
    expect(normalAgeFor(2013)).toBeNull();
  });
});

describe("monthsFromLifeExpectancy", () => {
  it("adds 8 months per year of life expectancy above 2012's and rounds to the nearest month", () => {
    expect(monthsFromLifeExpectancy(18.84)).toBe(age(66, 0));
    expect(monthsFromLifeExpectancy(19.75)).toBe(age(66, 7)); // 7.28
    expect(monthsFromLifeExpectancy(19.30)).toBe(age(66, 4)); // 3.68
    expect(monthsFromLifeExpectancy(18.90)).toBe(age(66, 0)); // 0.48
    expect(monthsFromLifeExpectancy(18.91)).toBe(age(66, 1)); // 0.56
  });
});

describe("addMonthsToBirth", () => {
  it("lands on the same day of the month", () => {
    expect(addMonthsToBirth("1960-03-15", age(66, 9))).toBe("2026-12-15");
  });

  it("ends on the month's last day when it has no such day (Código Civil, art. 279.º, c))", () => {
    expect(addMonthsToBirth("1960-05-31", age(66, 9))).toBe("2027-02-28");
    expect(addMonthsToBirth("1964-02-29", age(67, 0))).toBe("2031-02-28");
    expect(addMonthsToBirth("1964-02-29", age(68, 0))).toBe("2032-02-29");
  });
});

describe("computeRetirementDate", () => {
  it("born 15 March 1960 reaches 2026's age on 15 December 2026", () => {
    expect(ok("1960-03-15")).toEqual(expect.objectContaining({
      date: "2026-12-15", year: 2026, ageMonths: age(66, 9), status: "portaria", act: "Portaria n.º 358/2024/1",
    }));
  });

  it("born 15 April 1960 misses 2026 and reaches 2027's age on 15 March 2027", () => {
    expect(ok("1960-04-15")).toEqual(expect.objectContaining({
      date: "2027-03-15", year: 2027, ageMonths: age(66, 11), status: "portaria", act: "Portaria n.º 476/2025/1",
    }));
  });

  it("the last birth on a published age and the first on the estimate", () => {
    expect(ok("1961-01-31")).toEqual(expect.objectContaining({ date: "2027-12-31", status: "portaria" }));
    expect(ok("1961-02-01")).toEqual(expect.objectContaining({
      date: "2028-02-01", year: 2028, ageMonths: age(67, 0), status: "portaria", basis: "portaria",
    }));
    expect(ok("1961-12-31")).toMatchObject({ date: "2028-12-31", status: "portaria" });
    expect(ok("1962-01-01")).toMatchObject({ date: "2029-01-01", status: "estimate", basis: "held" });
  });

  it("a 29 February birth on a published age", () => {
    expect(ok("1960-02-29")).toEqual(expect.objectContaining({ date: "2026-11-29", year: 2026, status: "portaria" }));
  });

  it("a 29 February birth in an estimated year ends on 28 February", () => {
    expect(ok("1964-02-29")).toEqual(expect.objectContaining({
      date: "2031-02-28", year: 2031, ageMonths: age(67, 0), status: "estimate", basis: "held",
    }));
  });

  it("starts on 1 January when the year's lower age was already reached (2023 fell to 66 years and 4 months)", () => {
    // 2022's 66 years and 7 months would land in 2023; 2023's 66 years and 4 months was reached in November 2022.
    expect(ok("1956-07-15")).toEqual(expect.objectContaining({ date: "2023-01-01", year: 2023, ageMonths: age(66, 4) }));
  });

  it("covers births from 1 January 1948, whose 66th birthday opens 2014", () => {
    expect(ok("1948-01-01")).toEqual(expect.objectContaining({ date: "2014-01-01", year: 2014, ageMonths: age(66, 0) }));
    expect(computeRetirementDate("1947-12-31")).toEqual({ ok: false, error: "tooEarly" });
  });

  it("rejects an empty, malformed, impossible or future date", () => {
    expect(computeRetirementDate("")).toEqual({ ok: false, error: "required" });
    expect(computeRetirementDate("1960-13-01")).toEqual({ ok: false, error: "invalid" });
    expect(computeRetirementDate("1961-02-29")).toEqual({ ok: false, error: "invalid" });
    expect(computeRetirementDate("60-01-01")).toEqual({ ok: false, error: "invalid" });
    expect(computeRetirementDate("2026-12-04", "2026-12-03")).toEqual({ ok: false, error: "future" });
    expect(computeRetirementDate("2026-12-03", "2026-12-03").ok).toBe(true);
  });
});

describe("timeUntil", () => {
  it("counts whole years, months and days, by the calendar", () => {
    expect(timeUntil("2026-12-03", "2026-12-15")).toEqual({ years: 0, months: 0, days: 12 });
    expect(timeUntil("2026-12-03", "2027-03-15")).toEqual({ years: 0, months: 3, days: 12 });
    expect(timeUntil("2026-12-03", "2031-02-28")).toEqual({ years: 4, months: 2, days: 25 });
    expect(timeUntil("2027-01-31", "2027-03-01")).toEqual({ years: 0, months: 1, days: 1 });
  });

  it("is null once the date is reached", () => {
    expect(timeUntil("2026-12-15", "2026-12-15")).toBeNull();
    expect(timeUntil("2027-01-01", "2026-12-15")).toBeNull();
  });
});
