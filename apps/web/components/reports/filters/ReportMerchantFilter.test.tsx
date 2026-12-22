// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { type ReactNode,useState } from "react";
import { afterEach, beforeAll, beforeEach, test, vi } from "vitest";

import commonMessages from "../../../messages/en/common.json";
import reportMessages from "../../../messages/en/reports.json";
import { ReportFiltersBar } from "./ReportFiltersBar";

/**
 * The Reports merchant filter against a stand-in for `GET /v1/account/transaction-merchants`
 * that answers as the API does: merchants sorted by name, filtered by `search`, at most `limit`
 * of them (20 by default, 50 at most). A household with more merchants than one page must still
 * find and pick any of them (#1560, the web side of #1409).
 */
const merchants = Array.from({ length: 300 }, (_, index) => ({
  transactionMerchantKey: index + 1,
  name: `Shop ${String(index + 1).padStart(3, "0")}`,
  website: null,
  logoUrl: null,
  resolvedLogoUrl: null,
}));

const { apiGet, link } = vi.hoisted(() => ({
  apiGet: vi.fn(),
  /** The merchant keys the report's URL carries when the page opens. */
  link: { merchantKeys: [] as string[] },
}));
vi.mock("@/lib/api/api", () => ({ default: { get: apiGet } }));
vi.mock("@/lib/api/account/useAccounts", () => ({
  default: () => ({ data: { accounts: [] } }),
}));
vi.mock("@/lib/api/category/useCategories", () => ({
  default: () => ({ data: undefined }),
}));
vi.mock("@/lib/api/tag/useTags", () => ({
  default: () => ({ data: undefined }),
}));
vi.mock("@/lib/household/useHouseholdMembers", () => ({
  useHouseholdMembers: () => ({ members: [], viewerAppuserKey: null }),
}));
vi.mock("@/components/household/MemberFilterSelect", () => ({
  MemberFilterSelect: () => null,
}));

/**
 * The URL-backed filter state, held in memory and opened from `link`: only the merchant keys
 * matter here.
 */
vi.mock("./useReportFilters", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./useReportFilters")>();
  return {
    ...actual,
    useReportFilters: () => {
      const [merchantKeys, setMerchantKeys] = useState<string[]>(
        () => link.merchantKeys,
      );
      const noop = () => {};
      return {
        filters: {
          fromDate: "2026-01-01",
          toDate: "2026-03-31",
          accountKeys: [],
          categoryKeys: [],
          merchantKeys,
          tagKeys: [],
          includePending: false,
          includeTransfers: false,
        },
        dateRange: {
          from: new Date("2026-01-01T00:00:00Z"),
          to: new Date("2026-03-31T23:59:59Z"),
        },
        activeFilterCount: merchantKeys.length,
        setDateRange: noop,
        setAccountKeys: noop,
        setCategoryKeys: noop,
        setMerchantKeys,
        setTagKeys: noop,
        setCurrencyKey: noop,
        setIncludePending: noop,
        setIncludeTransfers: noop,
        member: null,
        setMember: noop,
        resetFilters: () => setMerchantKeys([]),
      };
    },
  };
});

interface MerchantsParams {
  keys?: string;
  search?: string;
  limit?: number;
}

/**
 * `keys` names merchants by key, comma-separated: all of them, whatever `limit`. A key that is not
 * a positive integer fails the whole request, as the API answers 400.
 */
function merchantsApi(url: string, config?: { params?: MerchantsParams }) {
  if (url !== "/v1/account/transaction-merchants") {
    throw new Error(`Unexpected request: ${url}`);
  }
  const rawKeys = config?.params?.keys?.split(",");
  if (rawKeys?.some((key) => !/^[1-9]\d*$/.test(key))) {
    throw new Error("400: keys must be positive integers");
  }
  const keys = rawKeys?.map(Number);
  const search = (config?.params?.search ?? "").trim().toLowerCase();
  const limit = keys
    ? keys.length
    : Math.min(Number(config?.params?.limit ?? 20), 50);
  return {
    data: {
      transactionMerchants: merchants
        .filter(
          (merchant) =>
            (!keys || keys.includes(merchant.transactionMerchantKey)) &&
            merchant.name.toLowerCase().includes(search),
        )
        .slice(0, limit),
    },
  };
}

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
});

beforeEach(() => {
  link.merchantKeys = [];
  apiGet.mockReset();
  apiGet.mockImplementation(
    async (url: string, config?: { params?: MerchantsParams }) =>
      merchantsApi(url, config),
  );
});

afterEach(cleanup);

function renderClosedBar(
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  const user = userEvent.setup();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <NextIntlClientProvider
        locale="en"
        messages={{ ...commonMessages, ...reportMessages }}
        timeZone="Europe/Lisbon"
      >
        {children}
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  render(<ReportFiltersBar />, { wrapper });
  return user;
}

async function renderBar() {
  const user = renderClosedBar();
  await user.click(screen.getByRole("button", { name: "Filters" }));
  await user.click(await screen.findByRole("combobox", { name: "Merchants" }));
  return user;
}

const searchBox = () => screen.getByPlaceholderText("Search merchants…");

const option = (name: string) =>
  screen.findByRole("option", { name }, { timeout: 2000 });

const isTicked = (element: HTMLElement) =>
  element.getAttribute("aria-checked") === "true";

/**
 * The applied-filter chips outside the sheet name each merchant, not its key. The open sheet is
 * modal, so the chips behind it are hidden from the accessibility tree meanwhile.
 */
const chipValues = () =>
  within(screen.getByTestId("report-filters-bar"))
    .queryAllByRole("button", { name: /^Remove /, hidden: true })
    .map((chip) => chip.getAttribute("aria-label"));

async function search(user: ReturnType<typeof userEvent.setup>, text: string) {
  await user.clear(searchBox());
  if (text) await user.type(searchBox(), text);
}

test("searches the server, 50 at a time, and picks a merchant beyond the first page", async () => {
  const user = await renderBar();
  await search(user, "shop 287");
  await user.click(await option("Shop 287"));

  await waitFor(() =>
    assert.ok(
      apiGet.mock.calls.some(
        ([, config]) =>
          config?.params?.search === "shop 287" && config?.params?.limit === 50,
      ),
    ),
  );
  assert.deepEqual(chipValues(), ["Remove Shop 287 filter"]);
});

test("keeps a picked merchant in the list, ticked, once the search is cleared", async () => {
  const user = await renderBar();
  await search(user, "287");
  await user.click(await option("Shop 287"));
  await search(user, "");

  await screen.findByRole("option", { name: "Shop 001" }, { timeout: 2000 });
  const picked = await option("Shop 287");
  assert.ok(isTicked(picked));
  // Picked merchants lead the list.
  assert.equal(screen.getAllByRole("option")[0], picked);

  await user.click(picked);
  assert.deepEqual(chipValues(), []);
});

test("keeps selections from different searches, with their names, to remove", async () => {
  const user = await renderBar();
  await search(user, "287");
  await user.click(await option("Shop 287"));
  await search(user, "279");
  await user.click(await option("Shop 279"));
  await search(user, "");

  await screen.findByRole("option", { name: "Shop 001" }, { timeout: 2000 });
  assert.ok(isTicked(await option("Shop 287")));
  assert.ok(isTicked(await option("Shop 279")));
  assert.deepEqual(chipValues(), [
    "Remove Shop 287 filter",
    "Remove Shop 279 filter",
  ]);

  await user.click(await option("Shop 287"));
  assert.deepEqual(chipValues(), ["Remove Shop 279 filter"]);
});

test("shows a failed search with a retry instead of an empty result", async () => {
  const user = await renderBar();
  await screen.findByRole("option", { name: "Shop 001" }, { timeout: 2000 });
  apiGet.mockRejectedValueOnce(new Error("offline"));
  await search(user, "287");

  const alert = await screen.findByRole("alert", {}, { timeout: 2000 });
  assert.match(alert.textContent ?? "", /Couldn't load the merchants/);
  assert.equal(screen.queryByText("No results found."), null);

  await user.click(screen.getByRole("button", { name: "Try again" }));
  await user.click(await option("Shop 287"));
  assert.deepEqual(chipValues(), ["Remove Shop 287 filter"]);
});

test("names the merchants a report link picked, beyond the first page, in the chips and the list", async () => {
  link.merchantKeys = ["287", "279"];
  const user = renderClosedBar();

  await waitFor(
    () =>
      assert.deepEqual(chipValues(), [
        "Remove Shop 287 filter",
        "Remove Shop 279 filter",
      ]),
    { timeout: 2000 },
  );

  await user.click(screen.getByRole("button", { name: "Filters" }));
  await user.click(await screen.findByRole("combobox", { name: "Merchants" }));
  assert.ok(isTicked(await option("Shop 287")));
  assert.ok(isTicked(await option("Shop 279")));
});

test("asks once for a linked merchant the API does not name, and shows its key", async () => {
  link.merchantKeys = ["287", "9999"];
  renderClosedBar();

  await waitFor(
    () =>
      assert.deepEqual(chipValues(), [
        "Remove Shop 287 filter",
        "Remove 9999 filter",
      ]),
    { timeout: 2000 },
  );
  await new Promise((resolve) => setTimeout(resolve, 100));
  const lookups = apiGet.mock.calls.filter(([, config]) =>
    config?.params?.keys?.includes("9999"),
  );
  assert.deepEqual(
    lookups.map(([, config]) => config?.params?.keys),
    ["287,9999"],
  );
});

test("names linked merchants again when the report opens a second time from cached answers", async () => {
  link.merchantKeys = ["287"];
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  renderClosedBar(client);
  await waitFor(
    () => assert.deepEqual(chipValues(), ["Remove Shop 287 filter"]),
    { timeout: 2000 },
  );
  cleanup();

  renderClosedBar(client);
  await waitFor(
    () => assert.deepEqual(chipValues(), ["Remove Shop 287 filter"]),
    { timeout: 2000 },
  );
});

/** The `keys` of every request that asked for merchants by key, in order. */
const keyedRequests = () =>
  apiGet.mock.calls.flatMap(([, config]) =>
    config?.params?.keys ? [config.params.keys] : [],
  );

test("asks once for linked merchants, even when the first page names one of them first", async () => {
  // Shop 005 is on the first page, Shop 287 beyond it.
  link.merchantKeys = ["5", "287"];
  renderClosedBar();

  await waitFor(
    () =>
      assert.deepEqual(chipValues(), [
        "Remove Shop 005 filter",
        "Remove Shop 287 filter",
      ]),
    { timeout: 2000 },
  );
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual(keyedRequests(), ["5,287"]);
});

test("names the linked merchants with valid keys when the link also carries a malformed one", async () => {
  link.merchantKeys = ["287", "abc"];
  renderClosedBar();

  await waitFor(
    () =>
      assert.deepEqual(chipValues(), [
        "Remove Shop 287 filter",
        "Remove abc filter",
      ]),
    { timeout: 2000 },
  );
  assert.deepEqual(keyedRequests(), ["287"]);
});

test("names the first fifty of more linked merchants than one request may ask for", async () => {
  const linked = Array.from({ length: 60 }, (_, index) => String(index + 201));
  link.merchantKeys = linked;
  renderClosedBar();

  await waitFor(
    () =>
      assert.deepEqual(chipValues(), [
        ...linked.slice(0, 50).map((key) => `Remove Shop ${key} filter`),
        ...linked.slice(50).map((key) => `Remove ${key} filter`),
      ]),
    { timeout: 2000 },
  );
  assert.deepEqual(keyedRequests(), [linked.slice(0, 50).join(",")]);
});

test("fills a free lookup slot when an already named merchant is removed", async () => {
  link.merchantKeys = Array.from({ length: 51 }, (_, index) => String(index + 201));
  const user = renderClosedBar();
  await screen.findByRole("button", { name: "Remove Shop 201 filter" });
  await user.click(screen.getByRole("button", { name: "Remove Shop 201 filter" }));
  await screen.findByRole("button", { name: "Remove Shop 251 filter" });
});
