// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, test, vi } from "vitest";

import messages from "../../messages/en/common.json";
import { useTickerAutocomplete } from "./use-ticker-autocomplete";

const { known, search } = vi.hoisted(() => ({ known: vi.fn(), search: vi.fn() }));
vi.mock("@/lib/api/financial-markets/getKnownTicker", () => ({
  getKnownTicker: known,
}));
vi.mock("@/lib/api/financial-markets/useTickerSearch", () => ({
  getTickerSearch: search,
}));

afterEach(() => {
  cleanup();
  known.mockReset();
  search.mockReset();
});

function Wrapper({ children }: { children: React.ReactNode }) {
  return <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">{children}</NextIntlClientProvider>;
}

test("two ticker pickers debounce independently", async () => {
  search.mockResolvedValue([]);
  const { result } = renderHook(() => [
    useTickerAutocomplete({ onTickerSelected: vi.fn() }),
    useTickerAutocomplete({ onTickerSelected: vi.fn() }),
  ], { wrapper: Wrapper });
  act(() => {
    result.current[0].autocomplete.setQuery("ACME");
    void result.current[0].autocomplete.refresh();
    result.current[1].autocomplete.setQuery("BETA");
    void result.current[1].autocomplete.refresh();
  });
  await waitFor(() => expect(search.mock.calls).toEqual([["ACME"], ["BETA"]]));
});

test("rapid edits in one picker settle on the most recent request", async () => {
  search.mockResolvedValue([]);
  const { result } = renderHook(() => useTickerAutocomplete({ onTickerSelected: vi.fn() }), { wrapper: Wrapper });
  await act(async () => {
    const { autocomplete } = result.current;
    autocomplete.setQuery("AC");
    const first = autocomplete.refresh();
    autocomplete.setQuery("ACME");
    const second = autocomplete.refresh();
    await Promise.all([first, second]);
  });
  expect(search.mock.calls).toEqual([["ACME"]]);
});

const refused = (status: number, code: string) =>
  Object.assign(new Error(code), { response: { data: { code }, status } });

async function type(
  result: { current: ReturnType<typeof useTickerAutocomplete> },
  query: string,
) {
  await act(async () => {
    result.current.autocomplete.setQuery(query);
    await result.current.autocomplete.refresh();
  });
}

const AIRBUS = {
  currency: "EUR",
  exchange: "XPAR",
  financialAssetId: 7,
  isin: "NL0000235190",
  name: "Airbus SE",
  symbol: "AIR.PA",
};

test("without market data a typed ticker is looked up, and only a pick chooses it", async () => {
  search.mockRejectedValue(refused(501, "feature_disabled"));
  known.mockResolvedValue([AIRBUS]);
  const onTickerSelected = vi.fn();
  const { result } = renderHook(
    () => useTickerAutocomplete({ acceptsTypedTicker: true, onTickerSelected }),
    { wrapper: Wrapper },
  );
  await type(result, "ai");
  expect(result.current.searchProblem).toBe("unavailable");
  await type(result, "air");
  expect(search.mock.calls).toEqual([["ai"]]);
  expect(known.mock.calls).toEqual([["ai"], ["air"]]);
  expect(result.current.autocompleteState?.collections[0]?.items).toEqual([
    expect.objectContaining(AIRBUS),
  ]);
  expect(onTickerSelected).not.toHaveBeenCalled();

  act(() => result.current.onItemClick("AIR.PA", AIRBUS));
  expect(onTickerSelected.mock.calls).toEqual([["AIR.PA", AIRBUS]]);
  await type(result, "AIR.P");
  expect(onTickerSelected).toHaveBeenLastCalledWith("");
});

test("an unknown ticker and a lookup that failed are told apart", async () => {
  search.mockRejectedValue(refused(501, "feature_disabled"));
  const { result } = renderHook(
    () =>
      useTickerAutocomplete({
        acceptsTypedTicker: true,
        onTickerSelected: vi.fn(),
      }),
    { wrapper: Wrapper },
  );
  known.mockResolvedValueOnce([]);
  await type(result, "NOPEX");
  expect(result.current.searchProblem).toBe("unknown");
  known.mockRejectedValueOnce(new Error("Network Error"));
  await type(result, "NOPE");
  expect(result.current.searchProblem).toBe("lookup-failed");
  await type(result, "");
  expect(result.current.searchProblem).toBe("unavailable");
});

test("a picker that needs a search result never takes typed text", async () => {
  search.mockRejectedValue(refused(501, "feature_disabled"));
  const onTickerSelected = vi.fn();
  const { result } = renderHook(
    () => useTickerAutocomplete({ onTickerSelected }),
    { wrapper: Wrapper },
  );
  await type(result, "AAPL");
  expect(result.current.searchProblem).toBe("unavailable");
  expect(onTickerSelected).not.toHaveBeenCalled();
});

test("a failed search can be tried again, and a good one clears the message", async () => {
  search.mockRejectedValueOnce(refused(503, "internal_error"));
  search.mockResolvedValueOnce([]);
  const onTickerSelected = vi.fn();
  const { result } = renderHook(
    () => useTickerAutocomplete({ acceptsTypedTicker: true, onTickerSelected }),
    { wrapper: Wrapper },
  );
  await type(result, "AAP");
  expect(result.current.searchProblem).toBe("failed");
  await type(result, "AAPL");
  expect(result.current.searchProblem).toBeUndefined();
  expect(onTickerSelected).not.toHaveBeenCalled();
});
