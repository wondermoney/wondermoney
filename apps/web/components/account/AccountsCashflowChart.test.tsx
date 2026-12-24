// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import commonMessages from "../../messages/pt/common.json";
import AccountsCashflowChart from "./AccountsCashflowChart";

const chart = vi.hoisted(() => ({ data: [] as { month: string }[] }));

// Recharts needs layout jsdom lacks; the months it is given are what is under test.
vi.mock("@/components/ui/charts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/ui/charts")>()),
  BarChartBase: ({ data }: { data: { month: string }[] }) => {
    chart.data = data;
    return null;
  },
}));

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

test("the months are in the reader's language, and the API's own months west of UTC", () => {
  vi.stubEnv("TZ", "America/New_York");
  render(
    <NextIntlClientProvider locale="pt" messages={commonMessages}>
      <AccountsCashflowChart
        currencyCode="EUR"
        data={[
          { amount: 10, date: "2026-04-01T00:00:00.000Z" },
          { amount: 20, date: "2026-02-01T00:00:00.000Z" },
        ] as React.ComponentProps<typeof AccountsCashflowChart>["data"]}
      />
    </NextIntlClientProvider>,
  );

  assert.deepEqual(
    chart.data.map((row) => row.month),
    ["fev.", "abr."],
  );
});
