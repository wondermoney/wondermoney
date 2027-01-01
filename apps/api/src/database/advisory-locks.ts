/**
 * The namespaces of the two-argument advisory locks, `pg_advisory_xact_lock(namespace, key)`.
 *
 * Every two-argument lock in application code takes its namespace from here (tests that lock
 * inside their own database may use their own), and each value belongs to one lock. The
 * second argument is an integer id from the owner's own table, so two locks on one namespace
 * would make person 5's work wait for household 5's or account 5's. Add a new lock with the next
 * free value; never reuse one.
 *
 * The values are not stored anywhere, so changing one needs no migration. During a rolling
 * deploy, though, replicas on the old and the new value do not exclude each other until the
 * old ones stop.
 *
 * One-argument locks live in a separate key space from these: `recurring-detection.service.ts`
 * (a household's detection runs, key `tenantKey`) and the string keys locked through
 * `hashtext(...)` (`migrate.ts`, the first-account sign-up gate, portfolio import parser specs).
 */
export const ADVISORY_LOCK_NAMESPACE = {
  /** `data-export.service.ts`: a person's export starts; key `appuserKey`. */
  DATA_EXPORT_START: 650_065,
  /** `rule-run.service.ts`: a household's rule-run starts; key `tenantKey`. */
  RULE_RUN_START: 650_066,
  /** `household-restore.ts`: restores into one household; key `tenantKey`. */
  HOUSEHOLD_RESTORE: 650_067,
  /** `data-restore.service.ts`: a person's restore starts; key `appuserKey`. */
  DATA_RESTORE_START: 650_068,
  /** `account-recalculation.service.ts`: an account's recalculation starts; key `accountKey`. */
  ACCOUNT_RECALCULATION_START: 650_069,
  /**
   * `portfolio-transaction.service.ts`: sell checks and edits of one portfolio's trades; key
   * `portfolioKey`. An import finalizes in one transaction, so from its first sell row it holds
   * this lock until it commits, and other trade edits on that portfolio wait for it.
   */
  PORTFOLIO_TRADES: 650_070,
  /**
   * `portfolio-snapshot.service.ts`: rebuilding one portfolio's daily snapshots, or the nightly
   * update of today's row, from reading its trades to writing the rows; key `portfolioKey`. The
   * nightly update fetches market prices before taking it. No code holds this lock and then takes
   * another advisory lock; a rebuild that ever runs while holding PORTFOLIO_TRADES takes that one
   * first.
   */
  PORTFOLIO_SNAPSHOTS: 650_071,
  /**
   * `transfer-matching.service.ts`: a household's transfer-matching run, from reading its rows to
   * writing the pairs; key `tenantKey`. A caller that has already written rows in its transaction
   * and then runs matching in it (an amount edit, an assistant proposal) holds those rows while it
   * waits, so it takes this lock before writing them (`lockTransferMatching`).
   */
  TRANSFER_MATCHING: 650_072,
  /** `goal.service.ts`: cash assignments against one household's shared available balance. */
  GOAL_ASSIGNMENT: 650_073,
  /**
   * `budget-goals.service.ts`: which of a household's budgets counts its goals, from reading the
   * budgets to committing a new one or a new choice; key `tenantKey`. Apart from the household's own
   * lock (`lockTenant`) because a restore takes it too, holding rows that a member change may be
   * waiting for. Taken after the member's row (`createBudget`), and no other lock is waited for after it.
   */
  GOAL_COUNTING: 650_074,
  /**
   * `portfolio-transaction.service.ts`: trades saved by hand in one portfolio; key `portfolioKey`.
   * Each holds it shared from its insert to its commit, and waits for nothing while it does. A
   * positions import takes it exclusively for an instant, to wait for those, and holds it over nothing:
   * so a save by hand never waits for the length of an import. Taken after PORTFOLIO_TRADES by a sale,
   * before it by an import.
   */
  PORTFOLIO_TRADES_BY_HAND: 650_075,
} as const;
