import type { RefinementCtx } from "zod";

type OriginalTradePrice = {
  addOriginalCurrency: boolean;
  originalUnitPrice?: number | null;
  originalCurrencyId?: string;
};

/** An original price and its currency describe one amount and must be saved together. */
export function requireOriginalTradePrice(t: (key: string) => string) {
  return (value: OriginalTradePrice, ctx: RefinementCtx) => {
    if (!value.addOriginalCurrency) return;
    const invalid = value.originalUnitPrice == null || value.originalUnitPrice <= 0
      ? "invalid-amount"
      : !value.originalCurrencyId ? "invalid-currency" : undefined;
    if (invalid) {
      ctx.addIssue({ code: "custom", path: ["originalUnitPrice"], message: t(invalid) });
    }
  };
}
