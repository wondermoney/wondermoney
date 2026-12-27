// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, test, vi } from "vitest";

import type { NetWorth } from "@/lib/api/net-worth/useNetWorth";
import type { NetWorthPoint } from "@/lib/api/reports/types";
import {
  EN_MONEY_PATTERN,
  setStoredPrivacyMode,
  WithPrivacyMode,
} from "@/lib/privacy/privacy-test-utils";

import commonMessages from "../../messages/en/common.json";
import homeMessages from "../../messages/en/home.json";
import navigationMessages from "../../messages/en/navigation.json";
import { NetWorthHero } from "./NetWorthHero";

const state = vi.hoisted(() => ({
  netWorth: { netWorth: 0, rows: [] } as NetWorth,
  history: [] as NetWorthPoint[],
  historyError: null as Error | null,
  historyFilters: undefined as unknown,
}));

vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, ...props }: { href: string; children: unknown }) => (
    <a href={href} {...props}>
      {children as React.ReactNode}
    </a>
  ),
}));
vi.mock("@/components/account/AccountsFreshness", () => ({
  default: () => null,
}));
vi.mock("@/components/ui/charts/area-line-chart-base", () => ({
  AreaLineChartBase: ({
    data,
    tooltipValueFormatter,
  }: {
    data: { netWorth: number }[];
    tooltipValueFormatter: (...args: unknown[]) => React.ReactNode;
  }) => (
    <div data-testid="net-worth-chart" data-points={data.length}>
      {data.map((month, index) => (
        <span key={index} data-testid="tooltip">
          {tooltipValueFormatter(month.netWorth, "", {}, 0, month)}
        </span>
      ))}
    </div>
  ),
}));
vi.mock("@/lib/api/account/useAccounts", () => ({
  default: () => ({ data: { accounts: [] } }),
}));
vi.mock("@/lib/api/net-worth/useNetWorth", () => ({
  default: () => ({
    data: { netWorth: state.netWorth },
    error: null,
    isPending: false,
    refetch: () => {},
  }),
}));
vi.mock("@/lib/api/reports/netWorthHistory", () => ({
  default: (filters: unknown) => {
    state.historyFilters = filters;
    return {
      data: state.historyError
        ? undefined
        : { data: state.history, filters: {}, generatedAt: "" },
      error: state.historyError,
      isPending: false,
      refetch: () => {},
    };
  },
}));

const messages = { ...commonMessages, ...homeMessages, ...navigationMessages };

const point = (
  date: string,
  netWorth: number,
  isComplete = true,
): NetWorthPoint => ({
  date,
  isComplete,
  netWorth,
  breakdown: { assets: 0, liabilities: 0 },
});

function renderHero(props: Parameters<typeof NetWorthHero>[0] = {}) {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <NetWorthHero {...props} />
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 10, 4, 12), toFake: ["Date"] });
  state.netWorth = {
    netWorth: 136134.06,
    currencyCode: "EUR",
    rows: [
      { key: "accounts:Current", label: "Current", amount: 304516.39 },
      {
        key: "loans:Mortgage",
        label: "Mortgage",
        amount: -168382.33,
        isLiability: true,
      },
    ],
  };
  state.history = [
    point("2025-12-01T00:00:00.000Z", 107026.26),
    ...Array.from({ length: 10 }, (_, index) =>
      point(new Date(Date.UTC(2026, index)).toISOString(), 137069.69),
    ),
    point("2026-11-01T00:00:00.000Z", 136134.06),
  ];
  state.historyError = null;
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

test.each(["Pacific/Honolulu", "UTC", "Europe/Lisbon", "Pacific/Tongatapu"])(
  "the chart closes its months on the calendar of %s",
  (zone) => {
    const previous = process.env.TZ;
    process.env.TZ = zone;
    try {
      renderHero({ member: "shared" });
      assert.deepEqual(state.historyFilters, {
        memberKeys: ["shared"],
        timezone: zone,
      });
    } finally {
      if (previous === undefined) delete process.env.TZ;
      else process.env.TZ = previous;
    }
  },
);

test("net worth is the page's one h1, with its figure, its signed changes and both sides", () => {
  const { container } = renderHero();

  const headings = container.querySelectorAll("h1, h2, h3, h4, h5, h6");
  assert.equal(headings.length, 1);
  assert.equal(
    screen.getByRole("heading", { level: 1 }).textContent,
    "Net worth",
  );

  const text = container.textContent ?? "";
  assert.match(text, /€136,134\.06/);
  assert.match(text, /−€935\.63\s*since the end of October(?! 20)/);
  assert.match(text, /\+€29,107\.80\s*since the end of December 2025/);
  assert.match(text, /You own\s*€304,516\.39/);
  assert.match(text, /You owe\s*€168,382\.33/);
  assert.equal(
    screen.getByTestId("net-worth-chart").getAttribute("data-points"),
    "12",
  );
});

test("when the history fails the figure still stands, without changes or a chart", () => {
  state.historyError = new Error("history down");

  const { container } = renderHero();

  const text = container.textContent ?? "";
  assert.match(text, /€136,134\.06/);
  assert.doesNotMatch(text, /since the end of/);
  assert.match(text, /The change over time didn’t load\./);
  assert.ok(screen.getByRole("button", { name: "Try again" }));
  assert.equal(screen.queryByTestId("net-worth-chart"), null);
});

test("with no accounts the hero offers to add one", () => {
  state.netWorth = { netWorth: 0, currencyCode: "EUR", rows: [] };

  renderHero();

  assert.ok(screen.getByText("No accounts yet"));
  assert.equal(
    screen.getByRole("link", { name: "Add an account" }).getAttribute("href"),
    "/accounts",
  );
});

test("beside the no-accounts card the empty hero leaves the adding to the card", () => {
  state.netWorth = { netWorth: 0, currencyCode: "EUR", rows: [] };

  renderHero({ hideEmptyAction: true });

  assert.ok(screen.getByText("No accounts yet"));
  assert.equal(screen.queryByRole("link", { name: "Add an account" }), null);
});

test("privacy mode hides every figure in the hero and keeps the words", () => {
  setStoredPrivacyMode(true);
  try {
    const { container } = render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <WithPrivacyMode hidden>
          <NetWorthHero />
        </WithPrivacyMode>
      </NextIntlClientProvider>,
    );

    const text = container.textContent ?? "";
    assert.doesNotMatch(text, EN_MONEY_PATTERN);
    assert.doesNotMatch(text, /€\s*[\d−-]/);
    assert.match(text, /since the end of October/);
    assert.match(text, /You own/);
    assert.match(text, /Hidden amount/);
  } finally {
    setStoredPrivacyMode(false);
  }
});

test("a net worth that leaves out unconverted items carries a warning naming the currencies", () => {
  state.netWorth = {
    ...state.netWorth,
    unconverted: { count: 1, currencies: ["JPY"] },
  };
  const { container } = renderHero();
  assert.doesNotMatch(container.textContent ?? "", /since the end of/);
  assert.ok(screen.getByTestId("net-worth-chart"));

  fireEvent.click(
    screen.getByRole("button", { name: "Not every amount could be converted" }),
  );

  const note = screen.getByRole("note");
  assert.match(note.textContent ?? "", /leaves out 1 item/);
  assert.match(note.textContent ?? "", /No exchange rate yet for JPY\./);
  assert.equal(
    screen.queryByRole("link", { name: "Add an exchange rate" }),
    null,
  );
});

test("a complete net worth carries no warning", () => {
  state.netWorth = {
    ...state.netWorth,
    unconverted: { count: 0, currencies: [] },
  };
  renderHero();

  assert.equal(
    screen.queryByRole("button", {
      name: "Not every amount could be converted",
    }),
    null,
  );
});

test("a month known only in part is drawn and named once, and no change is measured across it", () => {
  state.history = [
    point("2026-08-01T00:00:00.000Z", 100000),
    point("2026-09-01T00:00:00.000Z", 110000, false),
    point("2026-10-01T00:00:00.000Z", 116134.06, false),
    point("2026-11-01T00:00:00.000Z", 136134.06),
  ];
  const { container } = renderHero();

  assert.equal(
    screen.getByTestId("net-worth-chart").getAttribute("data-points"),
    "4",
  );
  assert.deepEqual(
    screen.getAllByTestId("tooltip").map((tooltip) => tooltip.textContent),
    [
      "€100,000.00",
      "€110,000.00 · incomplete",
      "€116,134.06 · incomplete",
      "€136,134.06",
    ],
  );
  assert.match(
    screen.getByRole("note").textContent ?? "",
    /^Incomplete: Sep 2026 – Oct 2026\./,
  );
  assert.doesNotMatch(container.textContent ?? "", /since the end of/);
});

test("whole months carry no note", () => {
  renderHero();
  assert.equal(screen.queryByRole("note"), null);
});

test("a first price is no gain over a month it was added in, nor over one with nothing known", () => {
  // The API marks November incomplete: something was added in it after its last complete day.
  vi.setSystemTime(new Date(2026, 11, 20, 12));
  state.netWorth = { ...state.netWorth, netWorth: 23000 };
  const december = point("2026-12-01T00:00:00.000Z", 23000);
  for (const history of [
    [point("2026-11-01T00:00:00.000Z", 3000, false), december],
    [point("2026-10-01T00:00:00.000Z", 3000), december],
  ]) {
    state.history = history;
    const { container } = renderHero();
    assert.doesNotMatch(container.textContent ?? "", /since the end of/);
    cleanup();
  }
});

test("loans of which none could be converted read as a dash, not as nothing owed", () => {
  state.netWorth = {
    netWorth: 100,
    currencyCode: "EUR",
    rows: [{ key: "accounts:1", label: "Current", amount: 100 }],
    unconverted: { count: 1, currencies: ["JPY"] },
    unvalued: { assets: 0, loans: 1, portfolios: 0 },
  };
  renderHero();

  assert.equal(
    screen.getByText("You owe").nextElementSibling?.textContent,
    "—",
  );
});

test("shows an unavailable net worth and the warning when every account was omitted", () => {
  state.netWorth = {
    netWorth: 0,
    rows: [],
    unconverted: { count: 1, currencies: ["JPY"] },
    unvalued: { assets: 1, loans: 0, portfolios: 0 },
  };
  renderHero();
  assert.ok(screen.getByRole("button", { name: "Not every amount could be converted" }));
  assert.equal(screen.getAllByText("—").length, 2);
});

test("keeps a genuine zero beside an unpriced portfolio", () => {
  state.netWorth = {
    netWorth: 0,
    rows: [
      { key: "portfolios:1", label: "Unpriced", amount: 0 },
      { key: "accounts:1", label: "Current", amount: 0 },
    ],
    unconverted: { count: 1, currencies: [] },
    unvalued: { assets: 1, loans: 0, portfolios: 1 },
  };
  const { container } = renderHero();
  assert.equal(container.textContent?.match(/€0\.00/g)?.length, 3);
});
