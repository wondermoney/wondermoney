// @vitest-environment jsdom
import assert from "node:assert/strict";

import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, test, vi } from "vitest";

import messages from "../../messages/en/common.json";
import PortfolioCreateDialog from "./PortfolioCreateDialog";

const apiMock = vi.hoisted(() => ({ post: vi.fn() }));
const data = vi.hoisted(() => ({
  accounts: { accounts: [] } as Record<string, unknown>,
  currencies: [{ code: "EUR", currencyKey: 1, description: "Euro" }],
}));
vi.mock("@/lib/api/api", () => ({ default: apiMock }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/lib/api/account/useAccounts", () => ({
  default: () => ({ data: data.accounts }),
}));
vi.mock("@/lib/api/configs/useConfigs", () => ({
  default: () => ({ data: { currencies: data.currencies } }),
}));
// The page's own list query (below) stands for it.
vi.mock("@/lib/api/portfolio/usePortfolios", () => ({
  default: () => ({ data: undefined }),
}));
vi.mock("@/components/ui/dialog-responsive", () => ({
  DrawerDialog: ({
    children,
    footer,
  }: {
    children: ReactNode;
    footer?: ReactNode;
  }) => (
    <div>
      {children}
      {footer}
    </div>
  ),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  data.accounts = { accounts: [] };
  data.currencies = [{ code: "EUR", currencyKey: 1, description: "Euro" }];
});

/**
 * First-portfolio onboarding: the dialog shows while the list is empty, and
 * the page swaps it for the main layout as soon as the list holds a portfolio.
 */
function Onboarding({
  list,
  dashboard,
  setOpen,
  onPortfolioCreated,
}: {
  list: () => Promise<{ portfolios: unknown[] }>;
  dashboard: () => Promise<unknown>;
  setOpen: (open: boolean) => void;
  onPortfolioCreated: (portfolioKey: number) => void;
}) {
  const { data } = useQuery({ queryKey: ["portfolios"], queryFn: list });
  useQuery({
    queryKey: ["portfolio-dashboard", "aggregate", "YTD"],
    queryFn: dashboard,
  });
  if (data?.portfolios.length) return <p>Main layout</p>;
  return (
    <PortfolioCreateDialog
      isOpen
      setOpen={setOpen}
      showTrigger={false}
      onPortfolioCreated={onPortfolioCreated}
    />
  );
}

test("finishes onboarding even when the refreshed list unmounts the dialog before the dashboard answers", async () => {
  apiMock.post.mockResolvedValue({
    data: { portfolio: { portfolioKey: 4 } },
  });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  let created = false;
  const list = async () => ({
    portfolios: created ? [{ portfolioKey: 4 }] : [],
  });
  // The aggregate dashboard answers only once the test is over.
  let answerDashboard: (value: unknown) => void = () => undefined;
  let dashboardCalls = 0;
  const dashboard = () => {
    dashboardCalls += 1;
    if (dashboardCalls === 1) return Promise.resolve({});
    return new Promise((resolve) => {
      answerDashboard = resolve;
    });
  };
  const setOpen = vi.fn();
  const onPortfolioCreated = vi.fn();

  render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <Onboarding
          list={list}
          dashboard={dashboard}
          setOpen={setOpen}
          onPortfolioCreated={onPortfolioCreated}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );

  const name = await screen.findByRole("textbox");
  fireEvent.change(name, { target: { value: "Broker" } });
  created = true;
  fireEvent.submit(
    document.getElementById("create-portfolio-form") as HTMLFormElement,
  );

  await screen.findByText("Main layout");
  await waitFor(() => assert.deepEqual(onPortfolioCreated.mock.calls, [[4]]));
  assert.deepEqual(setOpen.mock.calls, [[false]]);
  // The dashboard was still loading all along.
  assert.equal(dashboardCalls, 2);
  answerDashboard({});
});

test("a new portfolio defaults to the viewer's own currency, not the first account's", async () => {
  // The first account is a partner's, in EUR; the viewer keeps USD, which the list names.
  data.accounts = {
    accounts: [{ accountOwnerAppuserKey: { currencyKey: { code: "EUR" } } }],
    currencyCode: "USD",
  };
  data.currencies = [
    { code: "EUR", currencyKey: 1, description: "Euro" },
    { code: "USD", currencyKey: 2, description: "US Dollar" },
  ];
  apiMock.post.mockResolvedValue({ data: { portfolio: { portfolioKey: 5 } } });

  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <PortfolioCreateDialog isOpen setOpen={vi.fn()} showTrigger={false} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );

  fireEvent.change(await screen.findByRole("textbox"), {
    target: { value: "Broker" },
  });
  fireEvent.submit(
    document.getElementById("create-portfolio-form") as HTMLFormElement,
  );

  await waitFor(() => assert.equal(apiMock.post.mock.calls.length, 1));
  assert.equal(
    (apiMock.post.mock.calls[0]?.[1] as { currencyId: string }).currencyId,
    "2",
  );
});
