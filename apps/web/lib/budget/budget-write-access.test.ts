import assert from "node:assert/strict";

import { test, vi } from "vitest";

import BudgetFromCalculatorPage from "@/app/[locale]/(full-layout)/budgets/from-calculator/page";
import BudgetLayout from "@/app/[locale]/(no-layout)/budgets/layout";

vi.mock("server-only", () => ({}));
const household = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/api-server", () => ({ getServerApi: async () => ({}) }));
vi.mock("@/lib/api/household/useHousehold", () => ({ getHousehold: household }));
vi.mock("@/lib/privacy/PrivacyModeBoundary", () => ({ PrivacyModeBoundary: () => null }));
vi.mock("@/components/budget/CalculatorBudgetHandoffReview", () => ({ CalculatorBudgetHandoffReview: () => null }));
vi.mock("@/components/calculator-handoff/CalculatorHandoffEmptyState", () => ({ CalculatorHandoffEmptyState: () => null }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => { throw new Error(url); },
  unstable_rethrow: (error: unknown) => { if (error instanceof Redirected) throw error; },
}));
/** What Next throws to send the person elsewhere, such as to signing in. */
const Redirected = vi.hoisted(() => class extends Error {});

const params = Promise.resolve({ locale: "pt" });
for (const [name, open] of [
  ["wizard", () => BudgetLayout({ children: "setup", params })],
  ["calculator", () => BudgetFromCalculatorPage({ params })],
] as const) {
  test(`opening the budget ${name} directly returns viewers to budgets in their language`, async () => {
    household.mockResolvedValue({ viewerAppuserKey: 7, members: [{ appuserKey: 7, role: "viewer" }] });
    await assert.rejects(open, { message: "/pt/budgets" });
    household.mockResolvedValue({ viewerAppuserKey: 7, members: [{ appuserKey: 7, role: "owner" }] });
    await assert.doesNotReject(open);
  });

  test(`the budget ${name} opens when the household can't be read, as the server decides`, async () => {
    household.mockRejectedValue(new Error("offline"));
    await assert.doesNotReject(open);
    household.mockRejectedValue(new Redirected("/pt/sign-in"));
    await assert.rejects(open, Redirected);
  });
}
