// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, test, vi } from "vitest";

import { type BudgetMove, useMoveBudgetAmount } from "../useMoveBudgetAmount";

const { api } = vi.hoisted(() => ({ api: { get: vi.fn(), post: vi.fn() } }));
vi.mock("@/lib/api/api", () => ({ default: api }));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

afterEach(() => {
  cleanup();
  api.get.mockReset();
  api.post.mockReset();
});

const line = (category_key: number, category_budgeted_amount: number) => ({
  category_budgeted_amount,
  category_key,
  child_category_name: "Line",
});
/** Every read of the month finds the plans from before any move. */
const nothingMoved = {
  data: { budget: { categories: [line(1, 100), line(2, 50)] } },
};
const moveOf = (amount: number) =>
  ({
    request: {
      amount,
      source: { categoryKey: 1, planned: 100 },
      target: { categoryKey: 2, planned: 50 },
    },
    sourcePlan: 100 - amount,
    targetPlan: 50 + amount,
  }) as BudgetMove;
const refused = (status: number, code: string) =>
  Object.assign(new Error(code), { response: { data: { code }, status } });

function setup() {
  api.get.mockResolvedValue(nothingMoved);
  const { result } = renderHook(
    () => useMoveBudgetAmount({ budgetKey: 7, month: 1, year: 2027 }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={new QueryClient()}>
          {children}
        </QueryClientProvider>
      ),
    },
  );
  const move = (amount: number) =>
    act(() => result.current.mutateAsync(moveOf(amount)));
  const keys = () =>
    api.post.mock.calls.map(
      ([, , { headers }]) => headers["Idempotency-Key"] as string,
    );
  return { keys, move };
}

test("a move sent again after a lost answer has the same key, and the next one its own", async () => {
  const { keys, move } = setup();
  api.post
    .mockRejectedValueOnce(new Error("Network Error"))
    .mockResolvedValue({});
  assert.equal(await move(4), "notMoved");
  assert.equal(await move(4), "moved");
  assert.equal(await move(4), "moved");
  const [first, second, third] = keys();
  assert.match(first!, /^[\w-]{16,100}$/);
  assert.equal(second, first);
  assert.notEqual(third, first);
});

test("another move after a lost one is not made if the lost one arrived after all", async () => {
  const { keys, move } = setup();
  api.post
    .mockRejectedValueOnce(new Error("Network Error"))
    .mockRejectedValueOnce(refused(422, "request_key_reused"))
    .mockResolvedValue({});
  assert.equal(await move(4), "notMoved");
  assert.equal(await move(3), "stale");
  assert.equal(keys()[1], keys()[0]);
  assert.equal(await move(3), "moved");
  assert.notEqual(keys()[2], keys()[0]);
});
