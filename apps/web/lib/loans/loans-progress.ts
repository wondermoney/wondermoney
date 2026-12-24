import type { LoanListItem } from "@/lib/api/loan/types";

/**
 * How much of the active loans is repaid, together: what was borrowed less
 * what is still owed. Null when they cannot be added up, because a loan is in
 * another currency than the page's totals.
 */
export function loansProgress(
  loans: Pick<
    LoanListItem,
    | "currency"
    | "openingPrincipalBalance"
    | "originalPrincipal"
    | "outstandingPrincipal"
    | "status"
  >[],
  currency: string | null,
): { borrowed: number; repaid: number; percent: number } | null {
  const active = loans.filter((loan) => loan.status === "ACTIVE");
  if (
    active.length === 0 ||
    active.some((loan) => loan.currency.code !== currency)
  )
    return null;

  let borrowed = 0;
  let owed = 0;
  for (const loan of active) {
    borrowed += loan.originalPrincipal ?? loan.openingPrincipalBalance;
    owed += loan.outstandingPrincipal;
  }
  // Interest or fees added to the balance can leave more owed than was borrowed.
  const repaid = Math.max(0, borrowed - owed);
  if (!(borrowed > 0)) return null;
  return { borrowed, repaid, percent: (repaid / borrowed) * 100 };
}
