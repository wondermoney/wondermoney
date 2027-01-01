// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, test } from "vitest";

import { timelineDays } from "@/lib/home/timeline";

import commonMessages from "../../messages/en/common.json";
import homeMessages from "../../messages/en/home.json";
import { CashflowTimeline } from "./CashflowTimeline";

afterEach(cleanup);

test.each([1, 31])(
  "writes the largest figure over the line that marks today, on the %sst",
  (dayOfMonth) => {
    const received = new Date(Date.UTC(2026, 11, dayOfMonth - 5));
    const days = timelineDays({
      ahead: 27,
      back: 7,
      cashflow: [
        {
          amount: 3650,
          date: received.toISOString(),
          expenses: 0,
          income: 3650,
          savingsRate: null,
        },
      ],
      currency: "EUR",
      payments: [],
      today: new Date(2026, 11, dayOfMonth),
    });
    render(
      <NextIntlClientProvider
        locale="en"
        messages={{ ...commonMessages, ...homeMessages }}
      >
        <CashflowTimeline currency="EUR" days={days} />
      </NextIntlClientProvider>,
    );
    expect(screen.getByText("+€3,650").classList).toContain("bg-background");
  },
);
