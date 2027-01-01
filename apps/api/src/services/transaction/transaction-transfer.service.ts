import { type EntityManager, wrap } from '@mikro-orm/core';

import { Account } from '@entity/Account';
import type { Appuser } from '@entity/Appuser';
import { Goal } from '@entity/Goal';
import { Portfolio } from '@entity/Portfolio';
import type { Tenant } from '@entity/Tenant';
import { Transaction } from '@entity/Transaction';
import { TransactionAuditActorType, TransactionAuditEventType } from '@entity/TransactionAuditLog';
import { TransactionType } from '@entity/TransactionType';
import { isAccountVisibleTo, visibleAccountWhere } from '@service/account/account-access';
import { accountNameOrNull } from '@utils/account-name';
import { BadRequestError, ERROR_CODE, InternalServerError, NotFoundError } from '@utils/errors';

import { TransactionAuditService } from './transaction-audit.service';
import { lockTransactionRows } from './transaction-lock';

/**
 * A user re-typing a transaction: "mark as transfer" and its undo.
 *
 * Transfer matching (`transfer-matching.service.ts`) only types a row TRANSFER_OUT / TRANSFER_IN
 * when it finds the other half on another household account. A payment to a broker or to an
 * account outside WonderMoney has none, so the user says so here. The new type is audited as a USER
 * change of `transactionTypeKey`, which is what makes it user-set: matching never changes it back.
 *
 * The type must agree with the amount's direction: money out is PAYMENT or TRANSFER_OUT, money in
 * DEPOSIT or TRANSFER_IN. An outgoing transfer may name where the money went (another household
 * account the user can see, a portfolio or a goal of the household); the destination describes the
 * row only and is cleared when the row stops being an outgoing transfer.
 */
export const USER_SETTABLE_TYPES = ['TRANSFER_OUT', 'TRANSFER_IN', 'PAYMENT', 'DEPOSIT'] as const;
export type UserSettableType = (typeof USER_SETTABLE_TYPES)[number];

export const TRANSFER_DESTINATION_TYPES = ['account', 'portfolio', 'goal'] as const;
export interface TransferDestinationDto {
  key: number;
  /**
   * The destination's name. An account stored with a blank name is named after its bank when it has
   * one, and is otherwise `''`, which the clients show as their "unnamed account" label.
   */
  name: string;
  type: TransferDestinationType;
}

export interface TransferDestinationInput {
  key: number;
  type: TransferDestinationType;
}

export type TransferDestinationType = (typeof TRANSFER_DESTINATION_TYPES)[number];

/** The relations {@link transferDestinationOf} reads (an account's bank names it when it has no name). */
export const TRANSFER_DESTINATION_POPULATE = ['transferDestinationAccountKey', 'transferDestinationAccountKey.accountFinancialInstitutionKey', 'transferDestinationPortfolioKey', 'transferDestinationGoalKey'] as const;

export interface RetypeInput {
  actor: Appuser;
  /** Undefined: leave as it is. Null: clear it. */
  destination?: null | TransferDestinationInput;
  /**
   * The row is an outgoing transfer whose new amount ends it, and goes back to a payment. No amount or
   * direction is checked: depending on the edit the row may hold the new amount already, or an earlier 0.
   */
  endsTransfer?: boolean;
  tenant: Tenant;
  /** The loaded row, with `accountKey`, `transactionTypeKey` and {@link TRANSFER_DESTINATION_POPULATE} populated. */
  transaction: Transaction;
  typeName?: UserSettableType;
}

export interface RetypeResult {
  /**
   * Whether the destination changed: a portfolio or a goal named can end a pair with a guessed
   * salary, so transfer matching should look at the row again.
   */
  destinationChanged: boolean;
  /** Whether the type changed, so transfer matching should look at the row again. */
  typeChanged: boolean;
}

/**
 * Validate the whole request first, then apply it to `transaction` and audit it (flushed by the
 * caller). Throws 400 for a type against the amount's direction or a destination on anything but an
 * outgoing transfer, 404 for a destination the user cannot see.
 */
export async function retypeTransaction(em: EntityManager, input: RetypeInput): Promise<RetypeResult> {
  const { actor, tenant, transaction } = input;
  const currentType = transaction.transactionTypeKey?.name ?? null;
  const nextType = input.endsTransfer ? 'PAYMENT' : input.typeName ?? currentType;

  if (!input.endsTransfer && input.typeName !== undefined) {
    const amount = transaction.settlementAmount ?? 0;
    if (amount === 0) throw new BadRequestError('A transaction with no amount cannot be re-typed');
    const allowed = amount < 0 ? ['PAYMENT', 'TRANSFER_OUT'] : ['DEPOSIT', 'TRANSFER_IN'];
    if (!allowed.includes(input.typeName)) throw new BadRequestError(amount < 0 ? 'Money out can only be a payment or an outgoing transfer' : 'Money in can only be a deposit or an incoming transfer');
  }

  const destinationBefore = await storedDestination(em, transaction, tenant);
  let destinationAfter = nextType === 'TRANSFER_OUT' ? destinationBefore : null;
  let destinationEntity: Account | Goal | null | Portfolio = null;
  if (input.destination !== undefined && input.destination !== null) {
    if (nextType !== 'TRANSFER_OUT') throw new BadRequestError('Only an outgoing transfer has a destination');
    destinationEntity = await findDestination(em, input.destination, actor, tenant);
    if (input.destination.type === 'account' && input.destination.key === transaction.accountKey?.accountKey) throw new BadRequestError('A transfer cannot go to its own account');
    destinationAfter = input.destination;
  } else if (input.destination === null) {
    destinationAfter = null;
  }

  const typeChanged = nextType !== currentType;
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  if (typeChanged && nextType !== null) {
    const type = await em.findOne(TransactionType, { name: nextType });
    if (!type) throw new InternalServerError(`Transaction type ${nextType} not found`);
    transaction.transactionTypeKey = type;
    changes['transactionTypeKey'] = { from: currentType, to: nextType };
  }
  const destinationChanged = !sameDestination(destinationBefore, destinationAfter);
  if (destinationChanged) {
    // An account destination the actor cannot see was never loaded, so the flush would not see it
    // go: clear the column itself, in the caller's transaction when there is one.
    if (destinationBefore?.type === 'account' && !transaction.transferDestinationAccountKey) {
      // Written before the audit entry, which needs the account (`transaction-lock.ts`).
      await lockTransactionRows(em, tenant.tenantKey, [transaction.transactionKey]);
      await em.nativeUpdate(Transaction, { tenantKey: tenant, transactionKey: transaction.transactionKey }, { transferDestinationAccountKey: null }, { filters: false });
    }
    transaction.transferDestinationAccountKey = destinationAfter?.type === 'account' ? (destinationEntity as Account | null) ?? transaction.transferDestinationAccountKey : undefined;
    transaction.transferDestinationPortfolioKey = destinationAfter?.type === 'portfolio' ? (destinationEntity as null | Portfolio) ?? transaction.transferDestinationPortfolioKey : undefined;
    transaction.transferDestinationGoalKey = destinationAfter?.type === 'goal' ? (destinationEntity as Goal | null) ?? transaction.transferDestinationGoalKey : undefined;
    changes['transferDestination'] = { from: destinationBefore, to: destinationAfter };
  }
  if (Object.keys(changes).length > 0) {
    await TransactionAuditService.log(em, {
      accountKey: transaction.accountKey?.accountKey ?? null,
      actorAppuserKey: actor.appuserKey,
      actorType: TransactionAuditActorType.USER,
      appuserKey: actor.appuserKey,
      changes,
      eventType: TransactionAuditEventType.USER_EDIT,
      source: 'user-edit',
      tenantKey: tenant.tenantKey,
      transactionKey: transaction.transactionKey,
    }, { flush: false });
  }
  return { destinationChanged, typeChanged };
}

/**
 * The row's destination for display. An account the viewer cannot see (a partner's private one) is
 * not named. Populate {@link TRANSFER_DESTINATION_POPULATE} first.
 */
export function transferDestinationOf(transaction: Transaction, viewerAppuserKey: number, sharedAccountKeys: ReadonlySet<number>): null | TransferDestinationDto {
  const account = transaction.transferDestinationAccountKey;
  if (account) {
    // Not loaded: the tenant filter kept it from this viewer.
    if (!wrap(account).isInitialized() || account.deletedAt || !isAccountVisibleTo(account, viewerAppuserKey, sharedAccountKeys)) return null;
    return { key: account.accountKey, name: accountDestinationName(account), type: 'account' };
  }
  const portfolio = transaction.transferDestinationPortfolioKey;
  if (portfolio && wrap(portfolio).isInitialized() && !portfolio.deletedAt) return { key: portfolio.portfolioKey, name: portfolio.name, type: 'portfolio' };
  const goal = transaction.transferDestinationGoalKey;
  if (goal && wrap(goal).isInitialized() && !goal.deletedAt) return { key: goal.goalKey, name: goal.name, type: 'goal' };
  return null;
}

/** An account's own name, else its bank's display name, else `''`. */
function accountDestinationName(account: Account): string {
  const own = accountNameOrNull(account.accountName);
  if (own) return own;
  const institution = account.accountFinancialInstitutionKey;
  if (!institution || !wrap(institution).isInitialized()) return '';
  return institution.displayName?.trim() ?? '';
}

function sameDestination(a: null | TransferDestinationInput, b: null | TransferDestinationInput): boolean {
  return a?.type === b?.type && a?.key === b?.key;
}

/**
 * The row's destination as stored, read from the row with its household stated: under the tenant
 * filter MikroORM empties the loaded reference to an account the actor cannot see, and the row
 * would look as if it had none, so a change of type would leave the account behind.
 */
async function storedDestination(em: EntityManager, transaction: Transaction, tenant: Tenant): Promise<null | TransferDestinationInput> {
  const rows = (await em.getConnection().execute(
    'select "transfer_destination_account_key" as account, "transfer_destination_portfolio_key" as portfolio, "transfer_destination_goal_key" as goal from "transaction" where "transaction_key" = ? and "tenant_key" = ?',
    [transaction.transactionKey, tenant.tenantKey],
    'all',
    em.getTransactionContext(),
  )) as { account: null | number; goal: null | number; portfolio: null | number }[];
  const row = rows[0];
  if (row?.account != null) return { key: row.account, type: 'account' };
  if (row?.portfolio != null) return { key: row.portfolio, type: 'portfolio' };
  if (row?.goal != null) return { key: row.goal, type: 'goal' };
  return null;
}

/** A live destination in the household that the actor may see; 404 otherwise. */
async function findDestination(em: EntityManager, destination: TransferDestinationInput, actor: Appuser, tenant: Tenant): Promise<Account | Goal | Portfolio> {
  const found = destination.type === 'account'
    ? await em.findOne(Account, { $and: [visibleAccountWhere(actor.appuserKey), { accountKey: destination.key, deletedAt: null, tenantKey: tenant }] }, { populate: ['accountFinancialInstitutionKey'] })
    : destination.type === 'portfolio'
      ? await em.findOne(Portfolio, { deletedAt: null, portfolioKey: destination.key, tenantKey: tenant })
      : await em.findOne(Goal, { deletedAt: null, goalKey: destination.key, tenantKey: tenant });
  if (!found) throw new NotFoundError('Transfer destination not found', ERROR_CODE.TRANSFER_DESTINATION_NOT_FOUND);
  return found;
}
