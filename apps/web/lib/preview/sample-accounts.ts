/**
 * The one fictional account set used by every "here's what you'll get" preview.
 *
 * Every preview surface reads from here so they cannot drift apart: separate
 * invented datasets would show one total balance on Home and another on
 * Accounts in the same session — two different fictional people, one product.
 *
 * The institutions are the ones WonderMoney users actually connect (measured on
 * production 2026-08-23: Revolut, ActivoBank and BPI are all in the top six), so
 * the preview looks like the product rather than like a mockup. Every surface
 * that renders this must label it as a preview — it is illustrative, not the
 * viewer's money.
 */
export interface PreviewAccount {
  /** Signed: a credit card carries a negative balance, as it does in the real list. */
  balance: number;
  /** Two-letter chip used where a bank logo would need a network round-trip. */
  initials: string;
  institution: string;
  /** The name's key under `onboarding.samples.accounts`. */
  nameKey: "checking" | "credit-card" | "savings";
}

export const PREVIEW_ACCOUNTS: readonly PreviewAccount[] = [
  { balance: 3280.5, initials: "BP", institution: "Banco BPI", nameKey: "checking" },
  { balance: 8150, initials: "RE", institution: "Revolut", nameKey: "savings" },
  { balance: -1000.5, initials: "AB", institution: "ActivoBank", nameKey: "credit-card" },
];

/** 10,430 — derived, never written down twice. */
export const PREVIEW_TOTAL_BALANCE = PREVIEW_ACCOUNTS.reduce(
  (total, account) => total + account.balance,
  0,
);

/** The same person's month: its totals, and what the largest categories took of its spending. */
export const PREVIEW_MONTH = { income: 3200, spent: 2100, saved: 1100 } as const;

export const PREVIEW_SPENDING = [
  { category: "HOUSING", amount: 850 },
  { category: "FOOD", amount: 420 },
  { category: "TRANSPORTATION", amount: 180 },
] as const;
