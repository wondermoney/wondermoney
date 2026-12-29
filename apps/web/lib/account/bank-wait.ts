import type { Transaction } from "@/lib/api/account/useTransactions";

/**
 * How an entry typed on a bank-connected account stands with the bank's balance, as the API says:
 *
 * - `waiting`: the bank has not sent it; the account's expected balance counts it;
 * - `upcoming`: dated after today, so counted from its date on;
 * - `not_sent`: the bank did not send it within 7 days, so it counts no more;
 * - `in_balance`: a person said that the bank's balance already has it.
 */
export type BankWaitState = "in_balance" | "not_sent" | "upcoming" | "waiting";

const STATES = new Set<unknown>(["in_balance", "not_sent", "upcoming", "waiting"]);

type Waiting = Pick<Transaction, "bankWait" | "bankWaitAnswerable">;

/** Null for a row that never waits, from an older API, or in a state this version doesn't know. */
export const bankWaitState = ({ bankWait }: Waiting): BankWaitState | null =>
  bankWait && STATES.has(bankWait) ? bankWait : null;

/**
 * The answer the viewer may give about this entry: that the bank's balance already has it (`true`), or,
 * once somebody said so, that it doesn't yet (`false`). Null when there is nothing for them to answer.
 */
export function bankWaitAnswer(transaction: Waiting): boolean | null {
  const state = bankWaitState(transaction);
  if (!state || transaction.bankWaitAnswerable !== true) return null;
  return state !== "in_balance";
}
