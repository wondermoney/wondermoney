// @vitest-environment jsdom
import assert from "node:assert/strict";

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, test, vi } from "vitest";

import { useReportFilters } from "./useReportFilters";

const state = vi.hoisted(() => ({ snapshot: new URLSearchParams() }));

vi.mock("next/navigation", () => ({ useSearchParams: () => state.snapshot }));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({
    replace: (href: string) => window.history.replaceState(null, "", href),
  }),
}));
vi.mock("@/lib/api/household/useHousehold", () => ({
  default: () => ({ data: undefined }),
}));

afterEach(cleanup);

test("combines report filter changes made before the router renders a new snapshot", () => {
  window.history.replaceState(null, "", "/en/reports?unrelated=keep#cash-flow");
  state.snapshot = new URLSearchParams(window.location.search);
  const { result } = renderHook(() => useReportFilters());

  act(() => {
    result.current.setAccountKeys(["7"]);
    result.current.setMember("shared");
    result.current.setIncludePending(true);
  });

  const url = new URL(window.location.href);
  assert.equal(url.searchParams.get("accounts"), "7");
  assert.equal(url.searchParams.get("member"), "shared");
  assert.equal(url.searchParams.get("pending"), "true");
  assert.equal(url.searchParams.get("unrelated"), "keep");
  assert.equal(url.hash, "#cash-flow");
});
