import { describe, expect, it } from "vitest";

import {
  balanceSeriesChartData,
  type ChartDataPoint,
  mergeForecastIntoChartData,
} from "./account-forecast-chart-data";

const point = (
  year: number,
  month: number,
  day: number,
  balance: number,
): ChartDataPoint => ({
  x: new Date(year, month, day, 23, 59, 59, 999),
  balance,
  dailyAmount: 0,
});

const forecast = (
  currency: string,
  points: { balance: number; date: string }[],
) => ({ currency, points });

describe("mergeForecastIntoChartData", () => {
  it("anchors the dashed line on the last historical point and appends the forecast days", () => {
    const merged = mergeForecastIntoChartData(
      [point(2026, 2, 1, 1000), point(2026, 2, 2, 950)],
      forecast("EUR", [
        { balance: 950, date: "2026-03-02" },
        { balance: 900, date: "2026-03-03" },
        { balance: 850, date: "2026-03-04" },
      ]),
      "EUR",
    );

    expect(merged).toHaveLength(4);
    expect(merged[0]).toMatchObject({ balance: 1000, projectedBalance: null });
    expect(merged[1]).toMatchObject({ balance: 950, projectedBalance: 950 });
    expect(merged[2]).toMatchObject({ balance: null, projectedBalance: 900 });
    expect(merged[3]).toMatchObject({ balance: null, projectedBalance: 850 });
    expect(merged[2]!.x.getFullYear()).toBe(2026);
    expect(merged[2]!.x.getMonth()).toBe(2);
    expect(merged[2]!.x.getDate()).toBe(3);
  });

  it("leaves the chart alone when the forecast is in another currency", () => {
    const data = [point(2026, 2, 1, 1000), point(2026, 2, 2, 950)];
    const merged = mergeForecastIntoChartData(
      data,
      forecast("USD", [{ balance: 900, date: "2026-03-03" }]),
      "EUR",
    );

    expect(merged).toEqual(
      data.map((item) => ({ ...item, projectedBalance: null })),
    );
  });

  it("leaves the chart alone without a forecast", () => {
    const data = [point(2026, 2, 1, 1000)];
    expect(mergeForecastIntoChartData(data, null, "EUR")).toEqual([
      { ...data[0], projectedBalance: null },
    ]);
  });

  it("appends only future projections when the forecast has no exact anchor day", () => {
    const data = [point(2026, 2, 1, 1000), point(2026, 2, 3, 950)];
    const merged = mergeForecastIntoChartData(
      data,
      forecast("EUR", [
        { balance: 980, date: "2026-03-02" },
        { balance: 900, date: "2026-03-04" },
      ]),
      "EUR",
    );
    expect(merged.map((row) => [row.x.getDate(), row.projectedBalance])).toEqual([
      [1, null], [3, null], [4, 900],
    ]);
  });
});

describe("balanceSeriesChartData", () => {
  it("puts each day of the API's series on that local day, so the forecast anchors on today", () => {
    const data = balanceSeriesChartData([
      { date: "2026-03-01", balance: 1000, dailyAmount: 0 },
      { date: "2026-03-02", balance: 950, dailyAmount: 50 },
    ]);
    const merged = mergeForecastIntoChartData(
      data,
      forecast("EUR", [
        { balance: 950, date: "2026-03-02" },
        { balance: 900, date: "2026-03-03" },
      ]),
      "EUR",
    );

    expect(
      data.map((item) => [item.x.getDate(), item.balance, item.dailyAmount]),
    ).toEqual([
      [1, 1000, 0],
      [2, 950, 50],
    ]);
    expect(merged.map((item) => item.projectedBalance)).toEqual([
      null,
      950,
      900,
    ]);
  });
});
