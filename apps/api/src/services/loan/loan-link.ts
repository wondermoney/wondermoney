import { type EntityManager, type FilterQuery, raw } from '@mikro-orm/core';

import { LoanRepaymentLink } from '@entity/LoanRepaymentLink';
import type { Transaction } from '@entity/Transaction';

/**
 * Which rows of `loan_repayment_link` are links at all: neither the link nor its loan is deleted.
 * Deleting a loan removes its links, but earlier versions left the link of a hidden transaction
 * behind. Such a row counts as no link: its payment is ordinary spending, and can be split, linked
 * again or edited freely. Every reader asks here, so they agree.
 */

/** The alias of the link's loan inside {@link liveLoanLinkSql}, for its `loanCondition`. */
export const LINK_LOAN = '"repayment_loan"';

/**
 * SQL: `linkAlias` (a `loan_repayment_link`) is a link to a live loan. `loanCondition` adds a
 * condition on that loan, as {@link LINK_LOAN}.
 */
export function liveLoanLinkSql(linkAlias: string, loanCondition = 'true'): string {
  return `"${linkAlias}"."deleted_at" is null and exists (
      select 1 from "loan" as ${LINK_LOAN}
      where ${LINK_LOAN}."loan_key" = "${linkAlias}"."loan_key" and ${LINK_LOAN}."tenant_key" = "${linkAlias}"."tenant_key"
        and ${LINK_LOAN}."deleted_at" is null and ${loanCondition}
    )`;
}

/** SQL: the transaction `transactionAlias` is linked to a live loan. */
export function isLoanRepaymentSql(transactionAlias: string): string {
  return `exists (
      select 1 from "loan_repayment_link" as loan_link
      where loan_link."transaction_key" = "${transactionAlias}"."transaction_key"
        and loan_link."tenant_key" = "${transactionAlias}"."tenant_key"
        and ${liveLoanLinkSql('loan_link')}
    )`;
}

/** {@link liveLoanLinkSql} as a condition on `LoanRepaymentLink`. */
export function liveLoanLinkWhere() {
  return { deletedAt: null, [raw((alias) => liveLoanLinkSql(alias))]: true } satisfies FilterQuery<LoanRepaymentLink>;
}

/** Whether a transaction the caller may already see is linked to a live loan, hidden or not. */
export async function isLoanRepayment(em: EntityManager, transaction: Transaction): Promise<boolean> {
  return (await em.count(LoanRepaymentLink, { ...liveLoanLinkWhere(), transactionKey: transaction }, { filters: false })) > 0;
}
