import { type EntityManager, LockMode, QueryOrder } from '@mikro-orm/core';
import { generateInternalTransactionId } from '@wondermoney/shared';

import { DI } from '@app/app';
import { HIDDEN_FILTER } from '@app/database/filters/tenant-filter';
import { Account } from '@entity/Account';
import { Appuser } from '@entity/Appuser';
import { AppuserTenant } from '@entity/AppuserTenant';
import { Category } from '@entity/Category';
import { Currency } from '@entity/Currency';
import { Tag } from '@entity/Tag';
import { BankWait, SettlementBasis, Transaction } from '@entity/Transaction';
import { TransactionAuditActorType, TransactionAuditEventType } from '@entity/TransactionAuditLog';
import { TransactionStatus } from '@entity/TransactionStatus';
import { TransactionType } from '@entity/TransactionType';
import { assertAccountWritable } from '@service/account/account-access';
import { convertWithStatus, rateScope } from '@service/currency/exchange-rate';
import { triggerRecurringDetectionAfterTransactionIngestion } from '@service/recurring/post-transaction-ingestion-detection.service';
import type { SaveAnswer } from '@service/request-key/request-key.service';
import { applyRulesToNewTransactions } from '@service/rules/rule-application.service';
import { linkTags, resolveTags } from '@service/tag/tag.service';
import { accumulateChain, awaitsAccountAmount, chainAccountAmount, chainAppuserAmount, chainWhere, isBankLinkedAccount, loadChainRows, recalculateChainFromAccountBalance, storedAppuserBalance } from '@service/transaction/balance-chain.service';
import { isConnectedToBank } from '@service/transaction/bank-wait.service';
import { settleInAccountCurrency } from '@service/transaction/foreign-settlement.service';
import { findAssignableCategory } from '@service/transaction/household-category';
import { TransactionAuditService } from '@service/transaction/transaction-audit.service';
import { signTransactionAmount } from '@service/transaction/transaction-direction';
import { transactionMerchantService } from '@service/transaction/transaction-merchant.service';
import { rematchTransfersAfterEdit } from '@service/transaction/transfer-matching.service';
import { applyUserCategorization } from '@service/transaction/user-categorization.service';
import { ConflictError, ERROR_CODE, InternalServerError, NotFoundError, UnprocessableEntityError } from '@utils/errors';
import logger from '@utils/logger';
import { addMoney } from '@utils/money';

export interface TransactionData {
  accountId: number;
  /**
   * The member adding the transaction. They need write access to the account (checked here too,
   * so no caller can skip it); the row itself is the account owner's.
   */
  appuserKey: number;
  categoryId?: null | number;
  /**
   * The caller runs the household's rules itself, once for its whole batch (a file import).
   * Otherwise they run on this transaction as soon as it is created.
   */
  deferRules?: boolean;
  description?: string;
  /**
   * A person typed this entry (manual or confirmed OCR entry), so the description and merchant
   * they gave are theirs: rules never change them. On a bank-connected account the entry waits for the
   * bank to send it (`bank-wait.ts`). False for file imports.
   */
  enteredByHand?: boolean;
  exchangeRate?: number;
  nordigenInternalTransactionId?: string;
  notes?: null | string;
  originalAmount?: number;
  originalCurrencyId?: number;
  settlementAmount: number;
  settlementCurrencyId: number;
  /** Household tags to put on the new transaction. */
  tagIds?: number[];
  transactionDate: Date;
  transactionMerchantId?: null | number;
  transactionMerchantName?: null | string;
  transactionTypeId: number;
}

interface PreparedTransaction {
  account: Account;
  /** The member adding the transaction. */
  appuser: Appuser;
  appUserTenant: AppuserTenant;
  /** Whose transaction it is: the account's owner, as for an imported or synced row. */
  owner: Appuser;
  transaction: Transaction;
  transactionType: TransactionType;
}

function getTenantKeyValue(tenantKey: Transaction['tenantKey']): number {
  if (!tenantKey) {
    throw new InternalServerError('Transaction tenant not set');
  }

  return tenantKey.tenantKey;
}

/**
 * Service responsible for creating transactions with complex balance calculations
 * Extracted from the 438-line createTransactionLogic function in account.ts
 */
class TransactionCreationService {
  /**
   * Main entry point - creates a transaction with balance recalculation
   */
  async createTransaction(data: TransactionData, pairing?: EntityManager, saveAnswer?: SaveAnswer): Promise<Transaction> {
    try {
      // A paired entry shares the edit's transaction, including balance maintenance and audit.
      if (pairing && (!pairing.isInTransaction() || DI.em.getContext() !== pairing)) throw new Error('A paired entry requires its edit transaction');
      logger.info({ accountId: data.accountId }, 'Creating transaction');

      // Phase 1: Validate and prepare all entities
      const prepared = await this.validateAndPrepareTransaction(data);

      // Phase 2: Create the transaction entity
      this.buildTransactionEntity(prepared.transaction, data, prepared);

      // Phase 3: Set currency and calculate amounts
      await this.setCurrencyAndAmounts(prepared.transaction, data, prepared);

      // Phase 4: Handle merchant
      // A generated incoming transfer has no merchant. Never copy the sending account's identity.
      if (!pairing) await this.setMerchant(prepared.transaction, data, prepared.appUserTenant);

      // Phase 5: Resolve the category if provided. Only *resolve* it here — writing the
      // AppuserTransactionCategory link cascade-persists the still-unbalanced transaction, so the
      // link has to wait until phase 9, after the balance chain has been computed and stored.
      // Resolving up-front keeps the "unknown category never creates a transaction" behaviour.
      const category = data.categoryId ? await this.resolveCategory(data.categoryId, prepared.appUserTenant) : null;
      // Tags likewise: an unknown or foreign tag 404s before anything is written.
      const tags = await resolveTags(DI.em, prepared.appUserTenant.tenantKey.tenantKey, data.tagIds ?? []);

      // Phase 6: Set transaction status
      await this.setStatus(prepared.transaction);

      // Phases 7 to 9. An answer kept for a repeat of the request is saved with all of them or not at all.
      const choices = { category, pairing, tags };
      if (saveAnswer) {
        await DI.em.transactional(async (em) => {
          await this.saveTransaction(data, prepared, choices);
          await saveAnswer(em);
        });
      } else {
        await this.saveTransaction(data, prepared, choices);
      }

      // The caller pairs both rows before matching. Never queue work for an uncommitted entry.
      if (pairing) return prepared.transaction;

      // The household's rules, after the person's own choices (a category they picked is theirs, and
      // so are the description and merchant they typed). Never fails the create.
      if (!data.deferRules) {
        await applyRulesToNewTransactions(DI.em, getTenantKeyValue(prepared.transaction.tenantKey), [prepared.transaction.transactionKey], 'manual-transaction');
      }

      // A transfer typed by hand pairs with the other half the bank synced (whose deposit then stops
      // counting as income) now, not at the next sync. After the rules, which may set the category
      // matching reads. Best-effort: a failure is logged and the transaction stands. Matching runs on
      // its own unit of work, so the returned entity does not show a new counterpart.
      await rematchTransfersAfterEdit(DI.em, { dates: [prepared.transaction.transactionDate], tenantKey: getTenantKeyValue(prepared.transaction.tenantKey) });

      await triggerRecurringDetectionAfterTransactionIngestion(
        getTenantKeyValue(prepared.transaction.tenantKey),
        'manual-transaction',
      );

      logger.info({ transactionKey: prepared.transaction.transactionKey }, 'Transaction created successfully');

      return prepared.transaction;
    } catch (error) {
      logger.error({ accountId: data.accountId, error }, 'Failed to create transaction');
      throw error;
    }
  }

  /** Phases 7 to 9, and the audit entry: store the row in its account's balances, then the person's category and tags. */
  private async saveTransaction(data: TransactionData, prepared: PreparedTransaction, { category, pairing, tags }: { category: Category | null; pairing?: EntityManager; tags: Tag[] }): Promise<void> {
    // Phases 7 and 8: place the row in the account's balances and store it, under the account's
    // lock, as imports, edits and deletions do. Without it, two entries at once would each
    // build on balances that miss the other.
    await DI.em.transactional(async (em) => {
      // Read again under the lock: another entry may have moved the balance, or closed the account.
      const account = await em.refresh(prepared.account, pairing ? {} : { lockMode: LockMode.PESSIMISTIC_WRITE });
      if (!account) throw new NotFoundError(`Account not found: ${data.accountId}`);
      if (account.closed) throw new ConflictError('This account is closed');
      // The bank sends its own copy of what a person types here, and its balance may not have it yet:
      // the entry has no running balance and moves none until that is known.
      if (pairing && isBankLinkedAccount(account)) throw new ConflictError('A bank-connected account supplies its own transfer');
      if (data.enteredByHand && await isConnectedToBank(em, account.accountKey)) {
        if (pairing) throw new ConflictError('A bank-connected account supplies its own transfer');
        prepared.transaction.bankWait = BankWait.UNANSWERED;
        await em.persist(prepared.transaction).flush();
        return;
      }
      await this.calculateAndSetBalance(em, prepared.transaction, account);
      await em.persist(prepared.transaction).flush();
      // The bank's balance already counts what the account did, this row included, so the rows on
      // both sides of it are placed back from that balance now, as the next sync would. An account
      // moved from GoCardless keeps the balances recorded then: its syncs place the later rows.
      if (isBankLinkedAccount(account) && account.balance != null && !account.legacyBankHistoryThrough) await recalculateChainFromAccountBalance(em, account);
    });

    // Phase 9: Link the resolved category and update the merchant→category signals
    if (category) {
      await applyUserCategorization(DI.em, { actor: prepared.appuser, category, transactions: [prepared.transaction] });
    }
    if (tags.length > 0) {
      linkTags(DI.em, prepared.transaction, tags);
      await DI.em.flush();
    }

    // Record the creation in the audit trail (best-effort; never blocks the create). The type is
    // the user's choice, including a generic CSV row's, which carries a file id like a synced row:
    // transfer matching reads this entry as a user-set type and never re-types the row.
    await TransactionAuditService.log(DI.em, {
      accountKey: data.accountId,
      actorAppuserKey: data.appuserKey,
      actorType: TransactionAuditActorType.USER,
      appuserKey: prepared.owner.appuserKey,
      changes: {
        transactionTypeKey: { from: null, to: prepared.transactionType.name },
        ...(tags.length > 0 ? { tagKeys: { from: [], to: tags.map((tag) => tag.tagKey).sort((a, b) => a - b) } } : {}),
      },
      eventType: TransactionAuditEventType.CREATED,
      source: 'manual-transaction',
      tenantKey: getTenantKeyValue(prepared.transaction.tenantKey),
      transactionKey: prepared.transaction.transactionKey,
    });
  }

  /**
   * Phase 1: Validate all required entities and return them
   */
  private async validateAndPrepareTransaction(data: TransactionData): Promise<PreparedTransaction> {
    const appuser = await DI.em.findOne(Appuser, { appuserKey: data.appuserKey }, { populate: ['currencyKey'] });
    if (!appuser) {
      throw new InternalServerError('User not found');
    }

    const appUserTenant = await DI.em.getRepository(AppuserTenant).getAppuserTenantByAppuser(appuser);
    if (!appUserTenant) {
      throw new InternalServerError("User doesn't have AppuserTenant");
    }

    const transactionType = await DI.em.findOne(TransactionType, {
      transactionTypeKey: data.transactionTypeId,
    });
    if (!transactionType) {
      throw new InternalServerError(`TransactionType not found: ${data.transactionTypeId}`);
    }

    // Any member who may write to the account may add to it: its owner, and a member on a shared
    // account or on a private one shared with them for writing (404 when they cannot see it, 403
    // when they may only read it). The route guards check this too; it is repeated here so no
    // caller can skip it.
    await assertAccountWritable(DI.em, data.accountId, {
      appuserKey: appuser.appuserKey,
      householdRole: appUserTenant.role,
      tenantKey: appUserTenant.tenantKey.tenantKey,
    });

    const account = await DI.em.findOne(
      Account,
      {
        accountKey: data.accountId,
        deletedAt: undefined,
        tenantKey: appUserTenant.tenantKey,
      },
      { populate: ['accountOwnerAppuserKey.currencyKey', 'currencyKey'] },
    );
    if (!account) {
      throw new NotFoundError(`Account not found: ${data.accountId}`);
    }
    if (account.closed) {
      throw new ConflictError('This account is closed');
    }
    // The row is the owner's and is converted into their currency, the one the account's running
    // balance is kept in. Never the member's: their currency would break that chain.
    const owner = account.accountOwnerAppuserKey;
    if (!owner) {
      throw new InternalServerError(`Account has no owner: ${data.accountId}`);
    }

    const transaction = new Transaction();

    return {
      account,
      appuser,
      appUserTenant,
      owner,
      transaction,
      transactionType,
    };
  }

  /**
   * Phase 2: Build the basic transaction entity
   */
  private buildTransactionEntity(transaction: Transaction, data: TransactionData, prepared: PreparedTransaction): void {
    transaction.reviewed = true;
    transaction.transactionDate = data.transactionDate;
    transaction.internalTransactionId = generateInternalTransactionId(data.transactionDate, data.originalAmount ?? data.settlementAmount);
    transaction.nordigenInternalTransactionId = data.nordigenInternalTransactionId;
    transaction.transactionTypeKey = prepared.transactionType;
    transaction.settlementExchangeRate = data.exchangeRate;
    transaction.accountKey = prepared.account;
    transaction.description = data.description ?? undefined;
    transaction.notes = data.notes?.trim() || undefined;
    if (data.enteredByHand) {
      transaction.descriptionEditedByUser = !!data.description?.trim();
      transaction.merchantEditedByUser = true;
    }
    transaction.appuserKey = prepared.owner;
    transaction.tenantKey = prepared.appUserTenant.tenantKey;
  }

  /**
   * Phase 3: Set currencies and calculate amounts, signed by the transaction type's direction.
   *
   * An amount in another currency than the account's is settled in the account's, at the day's
   * rate (`foreign-settlement.service.ts`). With no rate only the person knows what they were
   * charged: 422 `account_amount_required`, and nothing is stored.
   */
  private async setCurrencyAndAmounts(
    transaction: Transaction,
    data: TransactionData,
    prepared: PreparedTransaction,
  ): Promise<void> {
    const transactionTypeName = prepared.transactionType.name;

    // Handle original amount and currency
    if (data.originalAmount && data.originalCurrencyId) {
      const originalCurrency = await DI.em.findOne(Currency, { currencyKey: data.originalCurrencyId });
      if (!originalCurrency) {
        throw new InternalServerError(`Currency not found: ${data.originalCurrencyId}`);
      }

      transaction.originalAmount = signTransactionAmount(data.originalAmount, transactionTypeName);
      transaction.originalCurrencyKey = originalCurrency;
    }

    // Handle settlement amount and currency
    const transactionCurrency = await DI.em.findOne(Currency, {
      currencyKey: data.settlementCurrencyId,
    });
    if (!transactionCurrency) {
      throw new InternalServerError(`Currency not found: ${data.settlementCurrencyId}`);
    }

    // The type sets the direction; a caller-signed amount must not be negated a second time.
    transaction.settlementAmount = signTransactionAmount(data.settlementAmount, transactionTypeName);
    transaction.settlementCurrencyKey = transactionCurrency;

    // In the owner's currency, like the account's other rows and its balance in that currency.
    const userCurrency = prepared.owner.currencyKey;
    transaction.appuserCurrencyKey = userCurrency;

    if (transactionCurrency.currencyKey !== prepared.account.currencyKey.currencyKey) {
      if (await settleInAccountCurrency(DI.em, transaction, prepared.account.currencyKey, rateScope(prepared.appUserTenant.tenantKey))) return;
      const { code: accountCurrency } = prepared.account.currencyKey;
      throw new UnprocessableEntityError(
        `No exchange rate from ${transactionCurrency.code} to ${accountCurrency} for this date. Send the amount charged in ${accountCurrency}, and the ${transactionCurrency.code} amount as the original one`,
        ERROR_CODE.ACCOUNT_AMOUNT_REQUIRED,
        { accountCurrency, transactionCurrency: transactionCurrency.code },
      );
    }

    // Through the one rate resolver: with no rate, no converted amount is stored (`missing`).
    const converted = await convertWithStatus(DI.em, transaction.settlementAmount, transactionCurrency, userCurrency, data.transactionDate, rateScope(prepared.appUserTenant.tenantKey));
    transaction.appuserSettlementAmount = converted.amount;
    transaction.appuserCurrencyExchangeRate = converted.rate ?? undefined;
    transaction.fxStatus = converted.fxStatus;
    transaction.settlementBasis = SettlementBasis.STATED;
  }

  /**
   * Phase 4: Handle merchant (existing or new)
   */
  private async setMerchant(transaction: Transaction, data: TransactionData, prepared: AppuserTenant): Promise<void> {
    transaction.transactionMerchantKey = await transactionMerchantService.resolveMerchant({
      tenant: prepared.tenantKey,
      transactionMerchantId: data.transactionMerchantId,
      transactionMerchantName: data.transactionMerchantName,
      viewerAppuserKey: data.appuserKey,
    });
  }

  /**
   * Phase 5: Resolve the requested category (read-only — see phase 9 for the write)
   */
  private async resolveCategory(categoryId: number, appUserTenant: AppuserTenant): Promise<Category> {
    const category = await findAssignableCategory(DI.em, appUserTenant.tenantKey, categoryId);

    if (!category) {
      throw new NotFoundError('Category not found');
    }

    return category;
  }

  /**
   * Phase 6: Set transaction status
   */
  private async setStatus(transaction: Transaction): Promise<void> {
    const transactionStatus = await DI.em.findOne(TransactionStatus, {
      name: 'BOOKED',
    });

    if (!transactionStatus) {
      throw new InternalServerError('TransactionStatus not found: BOOKED');
    }

    transaction.transactionStatusKey = transactionStatus;
  }

  /**
   * Phase 7: Place the transaction in the account's running-balance chain.
   *
   * The chain is a single total order — `(transactionDate, transactionKey)`, the same order the
   * transactions list endpoint renders — over which `balance` accumulates from the account's
   * opening balance. A new transaction therefore takes the balance of whatever precedes it, adds
   * its own amount, and every later transaction is re-accumulated from there. Insertion
   * order is irrelevant: only the position in that total order matters.
   */
  private async calculateAndSetBalance(em: EntityManager, transaction: Transaction, account: Account): Promise<void> {
    // A bank account the bank has never given a balance for, whose rows hold none either, has no
    // chain to place the row in: it is stored without a running balance and the account keeps none,
    // as the bank sync and an edit leave it. 0 would be a balance nobody reported.
    if (await this.hasNoKnownBalance(em, account)) return;
    const preceding = await this.findPrecedingBalance(em, transaction, account);

    transaction.balance = addMoney(preceding.balance, transaction.settlementAmount);
    // Unknown once either side has no user-currency amount; never carried on at face value.
    transaction.appuserCurrencyBalance = preceding.appuserCurrencyBalance == null || transaction.appuserSettlementAmount == null
      ? null
      : addMoney(preceding.appuserCurrencyBalance, transaction.appuserSettlementAmount);

    await this.recalculateFutureBalances(em, transaction, account);
  }

  /** A bank-linked account with no balance of its own and none on any settled row. */
  private async hasNoKnownBalance(em: EntityManager, account: Account): Promise<boolean> {
    if (!isBankLinkedAccount(account) || account.balance != null) return false;
    const withBalance = await em.count(
      Transaction,
      chainWhere(account, { balance: { $ne: null } }),
      { filters: { [HIDDEN_FILTER]: false } },
    );
    return withBalance === 0;
  }

  /**
   * The account balance immediately before the new transaction's position in the chain.
   *
   * Three sources, in order of preference:
   *  - the closest preceding transaction's stored balance;
   *  - when the new transaction is the oldest, the balance the first later transaction started
   *    from (its stored balance minus its own amount);
   *  - the account's own balance, when it has no transaction with a balance.
   *
   * A row an import has stored and not settled yet has no balance, and is passed over: read as 0,
   * it would replace the account's balance with the sum of the rows after it.
   */
  private async findPrecedingBalance(
    em: EntityManager,
    transaction: Transaction,
    account: Account,
  ): Promise<{ appuserCurrencyBalance: null | number; balance: number }> {
    // A new row always sorts last within its own date (serial key), so same-date rows precede it.
    const mostRecentOlder = await em.findOne(
      Transaction,
      // The chain's own membership, so nothing outside it (a deleted, pending or waiting row) can be
      // picked as a predecessor.
      chainWhere(account, { balance: { $ne: null }, transactionDate: { $lte: transaction.transactionDate } }),
      {
        // The chain is physical, so hidden rows count here too.
        filters: { [HIDDEN_FILTER]: false },
        // `transactionKey` breaks date ties deterministically and in the same direction as the
        // transactions list. Ordering by date alone would let Postgres pick any same-date row.
        orderBy: { transactionDate: QueryOrder.DESC, transactionKey: QueryOrder.DESC },
      },
    );

    if (mostRecentOlder) {
      logger.debug('Handling newer transaction scenario');

      return {
        appuserCurrencyBalance: storedAppuserBalance(mostRecentOlder, 0),
        balance: mostRecentOlder.balance ?? 0,
      };
    }

    const firstNewer = await em.findOne(
      Transaction,
      chainWhere(account, { balance: { $ne: null }, transactionDate: { $gt: transaction.transactionDate } }),
      {
        filters: { [HIDDEN_FILTER]: false },
        orderBy: { transactionDate: QueryOrder.ASC, transactionKey: QueryOrder.ASC },
      },
    );

    if (firstNewer) {
      logger.debug('Handling older transaction scenario');

      return {
        appuserCurrencyBalance: firstNewer.fxStatus != null && (firstNewer.appuserCurrencyBalance == null || chainAppuserAmount(firstNewer) == null)
          ? null
          : (firstNewer.appuserCurrencyBalance ?? 0) - (awaitsAccountAmount(firstNewer) ? 0 : firstNewer.appuserSettlementAmount ?? 0),
        balance: (firstNewer.balance ?? 0) - (chainAccountAmount(firstNewer) ?? 0),
      };
    }

    logger.debug('Handling empty account scenario');

    // First transaction on the account: the manually entered balance is the opening balance and the
    // transaction is applied on top of it, whether it is back-dated or not.
    return {
      appuserCurrencyBalance: storedAppuserBalance(account, 0),
      balance: account.balance ?? 0,
    };
  }

  /**
   * Recalculate balances for all transactions after the new transaction
   */
  private async recalculateFutureBalances(em: EntityManager, transaction: Transaction, account: Account): Promise<void> {
    // Membership, order and the accumulation arithmetic all come from the shared chain service,
    // so this path and bank sync cannot drift apart. Manual accounts hold only
    // BOOKED rows, so restricting the chain to settled rows changes nothing here.
    const futureTransactions = await loadChainRows(em, account, {
      transactionDate: { $gt: transaction.transactionDate },
    });

    const tail = accumulateChain(futureTransactions, {
      appuserCurrencyBalance: transaction.appuserCurrencyBalance ?? null,
      balance: transaction.balance ?? 0,
    });

    // A manual account's balance is the chain tail — it is derived, not provider-supplied. (A
    // bank-synced account is the other way round: see `recalculateChainFromAccountBalance`.)
    // Flushed atomically with the newly created transaction in Phase 8 so a persist failure
    // never leaves shifted future balances committed without the new row.
    if (!isBankLinkedAccount(account)) {
      account.balance = tail.balance;
      account.appuserCurrencyBalance = tail.appuserCurrencyBalance;
    }
  }
}

// Export singleton instance
export const transactionCreationService = new TransactionCreationService();
