import type { Request } from 'express';

import { DI } from '@app/database/di';
import { Budget } from '@entity/Budget';
import { ExpenseGroup } from '@entity/ExpenseGroup';
import { Goal } from '@entity/Goal';
import { Loan } from '@entity/Loan';
import { Portfolio } from '@entity/Portfolio';
import { Transaction } from '@entity/Transaction';
import { authedContext } from '@middleware/authed-context';
import { accountActor, assertAccountWritable, assertTransactionWritable } from '@service/account/account-access';
import { findSecurableAsset } from '@service/loan/loan-secured-asset';
import { isExpiredStatusName } from '@service/transaction/transaction-status';
import { NotFoundError } from '@utils/errors';
import { recordSettlementRequestSchema } from '@validators/expense-group';
import { fundGoalTransactionRequestSchema } from '@validators/goal';
import { createInstallmentPlanRequestSchema } from '@validators/installment-plan';
import { createLoanSchema, loanIdParamSchema } from '@validators/loan';
import { zParse } from '@validators/parser';
import { createPortfolioRequestSchema } from '@validators/portfolio';

/**
 * The `stillAllowed` checks of `savedOnce` (`request-key.ts`): a repeat with the same key gets the
 * first answer only from someone its handler would still let make the change. Each one asks what the
 * handler asks about the things the request names, and refuses as it does. The body is the first
 * request's, so it has passed the same validator before.
 */

const pathKey = (req: Request, name: string) => Number(req.params[name]);

/** A personal budget is seen by its owner alone; the tenant filter hides it from everyone else. */
export async function budgetStillVisible(req: Request): Promise<void> {
  if (!await DI.em.findOne(Budget, { budgetKey: pathKey(req, 'budgetKey'), deletedAt: undefined })) throw new NotFoundError('Budget not found');
}

export async function expenseGroupStillThere(req: Request): Promise<void> {
  const { tenantKey } = authedContext(req);
  if (!await DI.em.findOne(ExpenseGroup, { deletedAt: null, expenseGroupKey: pathKey(req, 'groupId'), tenantKey: { tenantKey } })) throw new NotFoundError('Expense group not found');
}

/** The transaction a goal paid for, and the goal itself. */
export async function fundedTransactionStillWritable(req: Request): Promise<void> {
  const { tenantKey } = authedContext(req);
  if (!await DI.em.findOne(Goal, { deletedAt: undefined, goalKey: pathKey(req, 'goalKey'), tenantKey: { tenantKey } })) throw new NotFoundError('Goal not found');
  const { body } = await zParse(fundGoalTransactionRequestSchema, req);
  await namedTransactionStillWritable(req, body.transactionKey);
}

/** The plan shows the payments it was created with, so they are checked as well as the card. */
export async function installmentCardStillWritable(req: Request): Promise<void> {
  const { body } = await zParse(createInstallmentPlanRequestSchema, req);
  await assertAccountWritable(DI.em, body.accountKey, accountActor(req));
  for (const link of body.links ?? []) await namedTransactionStillWritable(req, link.transactionKey);
}

export async function linkedAccountStillWritable(req: Request): Promise<void> {
  const { body } = await zParse(createPortfolioRequestSchema, req);
  if (body.accountLink) await assertAccountWritable(DI.em, body.accountLink.accountId, accountActor(req));
}

export async function securedAssetStillVisible(req: Request): Promise<void> {
  const { appuserKey, tenantKey } = authedContext(req);
  const { body } = await zParse(createLoanSchema, req);
  if (body.securedAssetKey != null) await findSecurableAsset(DI.em, { appuserKey, tenantKey }, body.securedAssetKey);
}

export async function settlementStillWritable(req: Request): Promise<void> {
  await expenseGroupStillThere(req);
  const { body } = await zParse(recordSettlementRequestSchema, req);
  if (body.transactionId != null) await namedTransactionStillWritable(req, body.transactionId);
}

/** A loan is its owner's alone. */
export async function loanStillOwned(req: Request): Promise<void> {
  const { appuserKey, tenantKey } = authedContext(req);
  const { params } = await zParse(loanIdParamSchema, req);
  const loan = await DI.em.findOne(Loan, { deletedAt: undefined, loanKey: params.loanId, ownerAppuserKey: { appuserKey }, tenantKey: { tenantKey } });
  if (!loan) throw new NotFoundError('Loan not found');
}

export async function portfolioStillOpen(req: Request): Promise<void> {
  const { tenantKey } = authedContext(req);
  const portfolio = await DI.em.findOne(Portfolio, { closedAt: undefined, deletedAt: undefined, portfolioKey: pathKey(req, 'portfolioId'), tenantKey: { tenantKey } });
  if (!portfolio) throw new NotFoundError('Portfolio not found');
}

/**
 * The transaction a request names is live, on an account the person sees and may change.
 * `assertTransactionWritable` leaves a transaction that is gone to its caller's own 404: here there is
 * no handler behind the check, only the kept answer. One that expired counts as gone.
 */
async function namedTransactionStillWritable(req: Request, transactionKey: number): Promise<void> {
  const actor = accountActor(req);
  const transaction = await DI.em.findOne(
    Transaction,
    { deletedAt: null, tenantKey: { tenantKey: actor.tenantKey }, transactionKey },
    { filters: false, populate: ['transactionStatusKey'] },
  );
  if (!transaction || isExpiredStatusName(transaction.transactionStatusKey?.name)) throw new NotFoundError('Transaction not found');
  await assertTransactionWritable(DI.em, transactionKey, actor);
}
