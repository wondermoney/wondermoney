// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ComponentProps } from "react";
import { afterEach, test, vi } from "vitest";

import type { SupportedCurrencyCodes } from "@/lib/utils/currencySymbol";

import budgetMessages from "../../messages/en/budget.json";
import { BudgetLead } from "./BudgetLead";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function lead(props: Partial<ComponentProps<typeof BudgetLead>>) {
  const { container } = render(
    <NextIntlClientProvider locale="en" messages={budgetMessages}>
      <BudgetLead
        name="November"
        planned={100}
        spent={0}
        currency="EUR"
        {...props}
      />
    </NextIntlClientProvider>,
  );
  const [figure, line] = [...container.querySelectorAll("p")].map(
    (p) => p.textContent,
  );
  return { container, figure, line };
}

test("a month spent exactly to its plan has nothing left and is not over", () => {
  const { figure, line } = lead({ spent: 0.1 + 0.2, planned: 0.3 });
  assert.deepEqual([figure, line], ["€0.00", "left to spend in November"]);
});

test("the smallest amount past the plan is over it", () => {
  const euro = lead({ spent: 100.01 });
  assert.deepEqual(
    [euro.figure, euro.line],
    ["€0.01", "over plan in November"],
  );
  cleanup();
  const dinar = lead({
    spent: 100.001,
    currency: "KWD" as SupportedCurrencyCodes,
  });
  assert.deepEqual(
    [dinar.figure, dinar.line],
    ["KWD\u00a00.001", "over plan in November"],
  );
});

const november = { firstDay: "2026-11-01", lastDay: "2026-11-30" };

function on(day: string) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${day}T12:00:00Z`));
}

test("the current month marks today and says how much of the plan and the month has gone", () => {
  on("2026-11-15");
  const { container, line } = lead({ spent: 40, period: november });

  assert.equal(line, "left to spend in November, 15 days to go");
  assert.ok(screen.getByText("Today, 15"));
  assert.match(container.textContent ?? "", /40% of the plan spent/);
  assert.match(container.textContent ?? "", /50% of the month gone/);
});

test("a month that is not the current one has no today", () => {
  on("2026-12-02");
  const { container, line } = lead({ spent: 40, period: november });

  assert.equal(line, "left to spend in November");
  assert.equal(screen.queryByText(/Today/), null);
  assert.doesNotMatch(container.textContent ?? "", /gone/);
});

test("nothing to spend prints no share, and a carried overspend fills the bar", () => {
  const { container } = lead({ planned: 100, available: -50, spent: 0 });

  assert.doesNotMatch(container.textContent ?? "", /%|NaN|∞/);
  assert.equal(
    container
      .querySelector("[data-pace-fill]")
      ?.getAttribute("style")
      ?.replace(/\s/g, ""),
    "width:100%;",
  );
});

test("a month with a plan never says nothing is planned, whatever its adjustment took out", () => {
  const text = (props: Parameters<typeof lead>[0]) => {
    const { container } = lead(props);
    const content = container.textContent ?? "";
    cleanup();
    return content;
  };
  assert.match(text({ planned: 50, available: 0 }), /Nothing available/);
  assert.match(text({ planned: 50, available: -10 }), /Nothing available/);
  assert.match(text({ planned: 0 }), /Nothing planned/);
  assert.match(text({ planned: 0, available: -10 }), /Nothing planned/);
});

test("the share names the available amount when that is more or less than the plan", () => {
  const more = lead({ planned: 50, available: 450, spent: 90 });
  assert.match(
    more.container.textContent ?? "",
    /20% of the available amount spent/,
  );
  cleanup();
  const less = lead({ planned: 50, available: 20, spent: 5 });
  assert.match(
    less.container.textContent ?? "",
    /25% of the available amount spent/,
  );
  cleanup();
  // What floating point leaves of a carry and an adjustment that cancel out is no difference.
  const same = lead({ planned: 0.3, available: 0.1 + 0.2, spent: 0.15 });
  assert.match(same.container.textContent ?? "", /50% of the plan spent/);
});
