/**
 * The kinds of optional email an unsubscribe link can turn off: the API's `EmailCategory`
 * (`apps/api/src/services/email/email-preferences.ts`).
 */
export const EMAIL_OPT_OUT_CATEGORIES = [
  "ACCOUNT_RECOVERY",
  "BANK_SYNC_ALERTS",
  "BUDGET_ALERTS",
  "CREDIT_CARD_DUE_REMINDERS",
  "GROWTH",
  "IMPORT_REMINDERS",
  "MONTHLY_STORY",
  "WEEKLY_INSIGHTS",
] as const;

export type EmailOptOutCategory = (typeof EMAIL_OPT_OUT_CATEGORIES)[number];

/**
 * What an unsubscribe link turns off, as `GET /v1/marketing/email-opt-out` reads it: one kind of
 * email (two for a link from before each kind had its own), or every optional email.
 */
export type EmailOptOutScope =
  | { categories: EmailOptOutCategory[]; scope: "categories" }
  | { scope: "all" };

/**
 * The unsubscribe page's view of a link before anything is pressed: `invalid` for an expired,
 * altered or incomplete one (the API answers 400), `unavailable` when the API could not be asked.
 */
export type EmailOptOutLink =
  | ({ status: "valid" } & EmailOptOutScope)
  | { status: "invalid" }
  | { status: "unavailable" };
