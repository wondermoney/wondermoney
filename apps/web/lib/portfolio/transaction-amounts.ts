import type { RefinementCtx } from "zod";

type TradeAmounts = {
  hasFees: boolean;
  feeAmount?: number;
  addOriginalCurrency: boolean;
  originalUnitPrice?: number | null;
  originalCurrencyId?: string;
};

/** Validate the optional amounts the user enabled on a trade. */
export function validateTradeAmounts(t: (key: string) => string) {
  return (value: TradeAmounts, ctx: RefinementCtx) => {
    // A missing amount on edit would leave the previous fee in place.
    if (value.hasFees && value.feeAmount == null) {
      ctx.addIssue({ code: "custom", path: ["feeAmount"], message: t("invalid-amount") });
    }
    if (!value.addOriginalCurrency) return;
    const invalid = value.originalUnitPrice == null || value.originalUnitPrice <= 0
      ? "invalid-amount"
      : !value.originalCurrencyId ? "invalid-currency" : undefined;
    if (invalid) {
      ctx.addIssue({ code: "custom", path: ["originalUnitPrice"], message: t(invalid) });
    }
  };
}
