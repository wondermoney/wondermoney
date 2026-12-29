// @vitest-environment jsdom
/**
 * Example data can never be taken for the person's own (issue #2080): every example screen is
 * drawn inside the frame and its bar, reads only `/v1/example`, keeps out of the app's cache, and
 * opens only for a visit the person started.
 */
import assert from "node:assert/strict";

import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { InternalAxiosRequestConfig } from "axios";
import { NextIntlClientProvider } from "next-intl";
import type { ComponentType, ReactNode } from "react";
import { afterEach, beforeAll, beforeEach, test, vi } from "vitest";

import api from "@/lib/api/api";
import {
  instanceFeatures,
  queryClientWithInstance,
} from "@/lib/api/instance/instance-fixture";
import { exampleApi, exampleUrl } from "@/lib/example/example-api";
import {
  type ExampleVisitSource,
  startExampleVisit,
} from "@/lib/example/example-visit";

import { ExampleDataOption } from "./ExampleDataOption";
import { ExampleShell } from "./ExampleShell";

const h = vi.hoisted(() => ({
  pathname: "/example",
  push: vi.fn(),
  replace: vi.fn(),
  track: vi.fn(),
}));

vi.mock("@/lib/analytics/track", () => ({ track: h.track }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({
    href,
    prefetch: _prefetch,
    ...props
  }: {
    href: string;
    prefetch?: boolean;
  }) => <a href={href} {...props} />,
  usePathname: () => h.pathname,
  useRouter: () => ({ push: h.push, replace: h.replace }),
}));

const messages = Object.assign(
  {},
  ...Object.values(
    import.meta.glob<Record<string, unknown>>("../../messages/en/*.json", {
      eager: true,
      import: "default",
    }),
  ),
);
const copy = messages.exampleData as Record<string, string>;

/** Every page under `/example`, so a screen added later is held to all of this too. */
const PAGES = Object.entries(
  import.meta.glob<ComponentType>("../../app/*/*/example/**/page.tsx", {
    eager: true,
    import: "default",
  }),
).map(([file, Page]) => ({
  Page,
  path: file.replace(/^.*\(example\)/u, "").replace(/\/page\.tsx$/u, ""),
}));

const OWN_ACCOUNT = {
  accountKey: 1,
  accountName: "Own account",
  accountOwnerAppuserKey: { currencyKey: { code: "EUR" } },
  balance: 0,
  currencyKey: { code: "EUR" },
};

const whole = {
  currencyCode: "EUR",
  isComplete: true,
  unconvertedCurrencies: [],
  unconvertedTransactions: 0,
};

/** The example household's answers. Nothing else is answered, so a stray request fails the test. */
const EXAMPLE_ANSWERS: Record<string, unknown> = {
  "/v1/example/": { household: { name: "Example family household" } },
  "/v1/example/account/transaction": {
    completeness: whole,
    hasMore: false,
    limit: 100,
    moneyIn: 0,
    moneyOut: 12.5,
    nextCursor: null,
    total: 1,
    totalAmount: -12.5,
    transactions: [
      {
        accountKey: {
          accountFinancialInstitutionKey: null,
          accountKey: 1,
          accountName: "Example Bank Current Account",
          currencyKey: { code: "EUR" },
        },
        appuserCurrencyKey: { code: "EUR" },
        appuserSettlementAmount: -12.5,
        appuserTransactionCategories: [],
        attachmentCount: 0,
        description: "Example purchase",
        descriptionDirty: "Example purchase",
        hidden: false,
        // Its badge would open the plan inside the app.
        installment: {
          count: 3,
          installmentPlanKey: 4,
          installmentPlanName: "Laptop",
          number: 1,
        },
        reviewed: true,
        settlementAmount: -12.5,
        settlementCurrencyKey: { code: "EUR" },
        splits: [],
        tags: [],
        transactionDate: "2026-12-10T00:00:00.000Z",
        transactionKey: 1,
        transactionTypeKey: { name: "WITHDRAWAL" },
      },
    ],
  },
  "/v1/example/budget/full": {
    budgets: [
      {
        accounts: [],
        budgetKey: 1,
        categories: [
          {
            category_amount: -80,
            category_available: 120,
            category_bg_color: "#fde68a",
            category_budgeted_amount: 200,
            category_icon: "users",
            category_is_system_category: false,
            category_key: 7,
            category_recurrency: null,
            category_rolled_over: 0,
            category_rollover_enabled: false,
            category_rollover_incomplete: false,
            category_text_color: "#111827",
            child_category_name: null,
            parent_category_key: null,
            parent_category_name: "Example category",
          },
        ],
        completeness: whole,
        currencyCode: "EUR",
        description: "",
        incomes: [],
        month: 12,
        name: "Example budget",
        period: { firstDay: "2026-12-01", lastDay: "2026-12-31" },
        periodStartDay: 1,
        rolloverCarriesOverspend: true,
        rolloverComplete: true,
        visibility: "household",
        year: 2026,
      },
    ],
  },
  "/v1/example/net-worth": {
    assets: { accounts: 4321, manualAssets: 0, portfolios: 0 },
    currencyCode: "EUR",
    isComplete: true,
    liabilities: { loans: 0 },
    rows: [
      {
        balance: 4321,
        id: 1,
        name: "Example Bank Current Account",
        type: "accounts",
      },
    ],
    totalNetWorth: 4321,
    unconvertedCurrencies: [],
    unsupportedCurrencies: {
      accounts: 0,
      loans: 0,
      manualAssets: 0,
      portfolios: 0,
    },
  },
  "/v1/example/portfolio/dashboard": {
    portfolios: [],
    summary: {
      assetCount: 1,
      currency: "EUR",
      lastUpdated: "2026-12-28T10:00:00.000Z",
      periodLabel: "YTD",
      periodReturn: 1,
      portfolioCount: 1,
      realizedGains: 0,
      totalGainLoss: 10,
      totalGainLossPercent: 1,
      totalValue: 1010,
      unrealizedGains: 10,
    },
  },
  "/v1/example/portfolio/holdings": {
    holdings: [
      {
        allocation: 100,
        currency: "EUR",
        currentValue: 1010,
        financialAssetKey: 11,
        financialAssetLogoUrl: null,
        financialAssetName: "Example fund",
        financialAssetSymbol: "EXF",
        financialAssetType: "ETF",
        quantity: 1,
        unrealizedGains: 10,
      },
    ],
  },
  "/v1/example/reports/net-worth-history": {
    currencyCode: "EUR",
    data: [],
    filters: {},
    generatedAt: "2026-12-28T10:00:00.000Z",
  },
};

let requests: { method: string; url: string }[] = [];
let ownAccounts: unknown[] = [];
let refuse: null | number = null;
const realAdapter = api.defaults.adapter;

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  window.matchMedia ??= ((query: string) => ({
    addEventListener: () => {},
    matches: false,
    media: query,
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});

beforeEach(() => {
  requests = [];
  ownAccounts = [];
  refuse = null;
  h.pathname = "/example";
  api.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
    const url = config.url!;
    requests.push({ method: config.method ?? "get", url });
    const respond = (status: number, data: unknown) => ({
      config,
      data,
      headers: {},
      status,
      statusText: "",
    });
    if (url === "/v1/account") return respond(200, { accounts: ownAccounts });
    if (refuse !== null || !(url in EXAMPLE_ANSWERS)) {
      const { AxiosError } = await import("axios");
      const status = refuse ?? 500;
      throw new AxiosError(
        "refused",
        "ERR",
        config,
        null,
        respond(status, {}) as never,
      );
    }
    return respond(200, EXAMPLE_ANSWERS[url]);
  };
});

afterEach(async () => {
  cleanup();
  // The visit ends a turn after the last screen of it is gone.
  await new Promise((resolve) => setTimeout(resolve, 0));
  api.defaults.adapter = realAdapter;
  h.push.mockClear();
  h.replace.mockClear();
  h.track.mockClear();
});

function wrap(node: ReactNode, client = queryClientWithInstance()) {
  return (
    <QueryClientProvider client={client}>
      <NextIntlClientProvider
        locale="en"
        messages={messages}
        timeZone="UTC"
        now={new Date("2026-12-28T12:00:00Z")}
      >
        {node}
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

function openAt(
  path: string,
  source: ExampleVisitSource = "home",
  client = queryClientWithInstance(),
) {
  const { Page } = PAGES.find((page) => page.path === path)!;
  h.pathname = path;
  startExampleVisit(source);
  return render(
    wrap(
      <ExampleShell>
        <Page />
      </ExampleShell>,
      client,
    ),
  );
}

const settled = () =>
  waitFor(() => {
    screen.getByText("Example family household");
    // A count, as printing an element that should not be there takes the worker's memory.
    assert.equal(
      document.querySelectorAll('[aria-busy="true"], .animate-pulse').length,
      0,
    );
  });

test("the example's screens are the ones its navigation lists, all inside the shell", async () => {
  openAt("/example");
  await settled();
  const listed = [
    ...screen.getByRole("navigation", { name: copy.nav }).querySelectorAll("a"),
  ].map((link) => link.getAttribute("href"));
  assert.deepEqual(listed.toSorted(), PAGES.map(({ path }) => path).toSorted());

  // One layout wraps every page, and it is the shell. No page has a layout of its own.
  const layouts = import.meta.glob<string>(
    "../../app/*/*/example/**/layout.tsx",
    { eager: true, import: "default", query: "?raw" },
  );
  assert.equal(Object.keys(layouts).length, 1);
  assert.match(
    Object.values(layouts)[0],
    /<ExampleShell>\{children\}<\/ExampleShell>/u,
  );
});

for (const { path } of PAGES) {
  test(`${path} says it is example data, whose it is, and the way out`, async () => {
    openAt(path);
    await settled();

    const bar = screen.getByRole("region", { name: copy.label });
    const said = screen.getByRole("status");
    assert.ok(bar.contains(said));
    assert.ok(said.textContent!.startsWith(copy.bar));
    assert.ok(screen.getByTestId("example-frame").contains(bar));
    // Outside what scrolls, so it is there at the end of a long screen too.
    assert.equal(screen.getByRole("main").contains(bar), false);

    // The way out is the only thing in the bar: nothing closes it.
    const buttons = [...bar.querySelectorAll("button, a")];
    assert.deepEqual(
      buttons.map((button) => button.textContent),
      [copy.action],
    );
    await userEvent.click(buttons[0]);
    assert.deepEqual(h.push.mock.calls, [["/"]]);
  });

  test(`${path} reads the example household alone, and has nothing that writes or leads elsewhere`, async () => {
    const own = queryClientWithInstance();
    own.setQueryData(["net-worth", null], { netWorth: { netWorth: 77777.77 } });
    const before = own.getQueryCache().getAll().length;
    openAt(path, "home", own);
    await settled();

    // The app's own cache gained the person's account list, and nothing of the example.
    const keys = own.getQueryCache().getAll();
    assert.equal(keys.length, before + 1);
    assert.equal(
      JSON.stringify(keys.map((q) => q.state)).includes("Example"),
      false,
    );
    assert.equal(document.body.textContent!.includes("77,777"), false);

    for (const link of screen.queryAllByRole("link"))
      assert.match(link.getAttribute("href")!, /^\/example(?:\/|$)/u);
    // What can be pressed only opens a row: it asks for nothing, goes nowhere and opens no dialog.
    for (const button of screen.getByRole("main").querySelectorAll("button"))
      await userEvent.click(button);
    assert.equal(document.querySelectorAll("[role=dialog]").length, 0);
    assert.deepEqual(h.push.mock.calls, []);
    assert.equal(
      document.querySelectorAll("input, select, textarea, [role=menuitem]")
        .length,
      0,
    );

    const asked = requests.filter(({ url }) => url !== "/v1/account");
    assert.ok(asked.length >= 2);
    for (const { method, url } of asked) {
      assert.equal(method, "get");
      assert.ok(url.startsWith("/v1/example/"), url);
    }
  });
}

for (const [path, title] of [
  ["/example", messages.homeOverview.month.title],
  ["/example/budgets", messages.navigation.budgets],
]) {
  test(`${path} says there is no budget while the month has none, under its heading`, async () => {
    const full = EXAMPLE_ANSWERS["/v1/example/budget/full"];
    EXAMPLE_ANSWERS["/v1/example/budget/full"] = { budgets: [] };
    try {
      openAt(path);
      await settled();
      screen.getByRole("heading", { name: title });
      screen.getByText(messages.homeOverview["budget-empty"].title);
    } finally {
      EXAMPLE_ANSWERS["/v1/example/budget/full"] = full;
    }
  });
}

test("a screen reader hears it again on each screen, by the screen's name", async () => {
  openAt("/example/budgets");
  await settled();
  assert.equal(
    screen.getByRole("status").textContent,
    `${copy.bar} ${messages.navigation.budgets}`,
  );
});

test("opened without asking for it, as by a reload or a link, it shows nothing and goes to the person's own Home", async () => {
  render(
    wrap(
      <ExampleShell>
        <p>Example figures</p>
      </ExampleShell>,
    ),
  );
  await waitFor(() => assert.deepEqual(h.replace.mock.calls, [["/"]]));
  assert.ok(screen.queryByText("Example figures") === null);
  assert.ok(requests.every(({ url }) => !url.startsWith("/v1/example")));
});

test("leaving ends the visit: going back to it does not open it again", async () => {
  const view = openAt("/example");
  await settled();
  view.unmount();
  await new Promise((resolve) => setTimeout(resolve, 0));

  render(
    wrap(
      <ExampleShell>
        <p>Example figures</p>
      </ExampleShell>,
    ),
  );
  await waitFor(() => assert.deepEqual(h.replace.mock.calls, [["/"]]));
  assert.ok(screen.queryByText("Example figures") === null);
});

test("it closes once the household has an account", async () => {
  ownAccounts = [OWN_ACCOUNT];
  openAt("/example");
  await waitFor(() => assert.deepEqual(h.replace.mock.calls, [["/"]]));
  assert.ok(screen.queryByTestId("example-frame") === null);
});

test("it closes when the server no longer lets the person look", async () => {
  refuse = 404;
  openAt("/example");
  await waitFor(() => assert.ok(h.replace.mock.calls.length > 0));
  assert.deepEqual(h.replace.mock.calls[0], ["/"]);
});

test("from the first run, the way out is back to its account step", async () => {
  openAt("/example", "first_run");
  await settled();
  await userEvent.click(screen.getByRole("button", { name: copy.action }));
  assert.deepEqual(h.push.mock.calls, [["/onboarding/account"]]);
});

test("the example's client can only read, and only the example", async () => {
  assert.equal(exampleUrl("/v1/net-worth"), "/v1/example/net-worth");
  assert.throws(() => exampleUrl("https://elsewhere.example/v1/net-worth"));
  assert.throws(() => exampleUrl("/api/auth/session"));
  assert.deepEqual(Object.keys(exampleApi), ["get"]);
});

test("the example colour is used by the example alone", () => {
  const sources = import.meta.glob<string>(
    ["../../{app,components,lib}/**/*.{ts,tsx}", "!**/*.test.{ts,tsx}"],
    { eager: true, import: "default", query: "?raw" },
  );
  const users = Object.entries(sources)
    .filter(([, source]) =>
      /(?:bg|text|border|ring|fill|stroke)-example\b|--example\b|--color-example\b/u.test(
        source,
      ),
    )
    .map(([file]) => file);
  assert.deepEqual(users, ["./ExampleShell.tsx"]);
});

const withExample = () =>
  queryClientWithInstance(instanceFeatures({ exampleData: true }));

for (const source of ["first_run", "home"] as const) {
  test(`the option opens the example and records it once (${source})`, async () => {
    render(wrap(<ExampleDataOption source={source} />, withExample()));
    await userEvent.click(
      await screen.findByRole("button", { name: copy.option }),
    );

    assert.deepEqual(h.push.mock.calls, [["/example"]]);
    // Not onboarding, not activation: this event is all there is.
    assert.deepEqual(h.track.mock.calls, [["example_data_opened", { source }]]);
    assert.ok(requests.every(({ method }) => method === "get"));
  });
}

test("no option on a server without a demo household, on one that does not say, or once there is an account", async () => {
  for (const client of [
    queryClientWithInstance(instanceFeatures({ exampleData: false })),
    queryClientWithInstance(),
  ]) {
    const view = render(wrap(<ExampleDataOption source="home" />, client));
    await waitFor(() => assert.equal(client.isFetching(), 0));
    assert.equal(view.container.innerHTML, "");
    view.unmount();
  }

  ownAccounts = [OWN_ACCOUNT];
  const client = withExample();
  const view = render(wrap(<ExampleDataOption source="home" />, client));
  await waitFor(() => assert.equal(client.isFetching(), 0));
  await act(async () => {});
  assert.equal(view.container.innerHTML, "");
});
