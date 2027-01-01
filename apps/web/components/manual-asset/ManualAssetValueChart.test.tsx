// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import messages from "../../messages/en/assets.json";
import ManualAssetValueChart from "./ManualAssetValueChart";

const chart = vi.hoisted(() => ({ render: vi.fn() }));
vi.mock("@/components/ui/charts/area-line-chart-base", () => ({
  AreaLineChartBase: (props: unknown) => {
    chart.render(props);
    return null;
  },
}));

afterEach(cleanup);

test("plots the actual valuation days on a time scale and changes value at the valuation", () => {
  const history = [
    { date: "2026-01-10", value: 100 },
    { date: "2026-01-11", value: 50 },
    { date: "2026-08-20", value: 80 },
  ];
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <ManualAssetValueChart history={history} currency="EUR" stepped />
    </NextIntlClientProvider>,
  );
  const props = chart.render.mock.lastCall?.[0];
  assert.deepEqual(
    props.data,
    history.map(({ date, value }) => ({ time: Date.parse(date), value })),
  );
  assert.equal(props.xType, "number");
  assert.equal(props.series[0].curve, "stepAfter");
  assert.deepEqual([1_250_000, 1_300_000].map(props.yFormatter), ["€1.25M", "€1.3M"]);
});
