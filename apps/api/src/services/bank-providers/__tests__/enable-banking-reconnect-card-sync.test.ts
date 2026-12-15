import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/transaction/transaction-deterministic-categorization.service', () => ({ default: { categorizeTransactionDeterministically: vi.fn().mockResolvedValue({ assigned: false, reason: 'none' }) } }));
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@service/transaction-enrichment/transaction-enrichment-enqueue.service', () => ({ enqueueTransactionEnrichmentForTenant: vi.fn().mockResolvedValue(undefined) }));

import { type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Account } from '@entity/Account';
import { AccountType } from '@entity/AccountType';
import { BankConnection, BankConnectionStatus } from '@entity/BankConnection';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { ReconnectCardQuestion } from '@entity/ReconnectCardQuestion';
import { Transaction } from '@entity/Transaction';
import { TransactionType } from '@entity/TransactionType';
import accountInitialSyncTransactionService from '@service/account/account-initial-sync-transaction.service';
import type { EnableBankingClient } from '@service/enable-banking/enable-banking-client.service';
import { createInitialEnableBankingAccounts } from '@service/enable-banking/enable-banking-initial-accounts.service';
import { answerReconnectCardQuestion, type ReconnectCardAnswer } from '@service/enable-banking/reconnect-card-question.service';
import { getRef } from '@utils/em-helpers';

import { EnableBankingProvider } from '../enable-banking.provider';
import type { BankConnectionRef } from '../types';

/*
 * A card linked before identification hashes were stored, and renamed by the person, is reconnected.
 * The Reconnect cannot match it, holds it back and asks; the person answers. The next sync then
 * fetches the card's whole history again through the new session: answered "same card", every
 * transaction must still be stored once. The real link, answer, provider, adapter and sync run against
 * a stubbed Enable Banking client.
 */

interface RawRow {
  booking_date?: string;
  credit_debit_indicator: 'CRDT' | 'DBIT';
  creditor?: { name?: string };
  entry_reference?: string;
  remittance_information?: string[];
  status: 'BOOK' | 'PDNG';
  transaction_amount: { amount: string; currency: string };
  value_date?: string;
}

function daysAgo(n: number): string {
  const day = new Date();
  day.setUTCDate(day.getUTCDate() - n);
  return day.toISOString().slice(0, 10);
}

/** The card's history; the bank keeps its references across sessions, except for one row that has none. */
const cardFeed = (): RawRow[] => [
  { booking_date: daysAgo(9), credit_debit_indicator: 'DBIT', creditor: { name: 'Cafe Central' }, entry_reference: 'CARD-COFFEE', remittance_information: ['CAFE CENTRAL'], status: 'BOOK', transaction_amount: { amount: '3.50', currency: 'EUR' }, value_date: daysAgo(9) },
  { booking_date: daysAgo(6), credit_debit_indicator: 'DBIT', creditor: { name: 'Livraria' }, entry_reference: 'CARD-BOOKS', remittance_information: ['LIVRARIA'], status: 'BOOK', transaction_amount: { amount: '24.90', currency: 'EUR' }, value_date: daysAgo(6) },
  { booking_date: daysAgo(4), credit_debit_indicator: 'CRDT', entry_reference: 'CARD-REFUND', remittance_information: ['REEMBOLSO'], status: 'BOOK', transaction_amount: { amount: '10.00', currency: 'EUR' }, value_date: daysAgo(4) },
  { booking_date: daysAgo(2), credit_debit_indicator: 'DBIT', creditor: { name: 'Pingo Doce' }, remittance_information: ['COMPRA PINGO DOCE'], status: 'BOOK', transaction_amount: { amount: '30.00', currency: 'EUR' }, value_date: daysAgo(2) },
];

describe('syncing a card the person answered a Reconnect question for', () => {
  const db = useTestDatabase();
  let feeds: Record<string, RawRow[]> = {};
  const client = {
    getAccountBalances: () => Promise.resolve({ balances: [] }),
    getAccountTransactions: (accountId: string) => Promise.resolve({ transactions: feeds[accountId] ?? [] }),
  } as unknown as EnableBankingClient;
  const provider = new EnableBankingProvider({ clientFor: () => client });
  let sequence = 0;

  interface Bank { connection: BankConnection; enableBanking: EnableBankingConnection; household: Household }

  async function seed() {
    const em = db.em();
    const household = await seedHousehold(em);
    for (const name of ['CARD_PAYMENT', 'DEPOSIT', 'PAYMENT']) {
      if (!(await em.findOne(TransactionType, { name }))) em.create(TransactionType, { displayName: name, name }, { partial: true });
    }
    // Reference data a link reads to mark a card as one.
    if (!(await em.findOne(AccountType, { description: 'CREDIT_CARD' }))) em.create(AccountType, { description: 'CREDIT_CARD' }, { partial: true });
    await em.flush();
    return household;
  }

  /** A completed consent, renewing `reconnects` when given. */
  async function consent(household: Household, reconnects?: Bank): Promise<Bank> {
    sequence += 1;
    const em = db.em();
    const accessValidUntil = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000);
    const connection = em.create(BankConnection, { accessValidUntil, appuserKey: household.appuser, externalId: `session-${sequence}`, provider: 'enable_banking', status: BankConnectionStatus.LINKED, tenantKey: household.tenant }, { partial: true });
    const enableBanking = em.create(EnableBankingConnection, {
      accessValidUntil,
      appuserKey: household.appuser,
      aspspCountry: 'PT',
      aspspName: 'Test Bank',
      bankConnectionKey: connection,
      ...(reconnects ? { reconnectsEnableBankingConnectionKey: getRef(em, EnableBankingConnection, reconnects.enableBanking.enableBankingConnectionKey) } : {}),
      sessionId: `session-${sequence}`,
      state: `state-${sequence}`,
      status: EnableBankingConnectionStatus.LINKED,
      tenantKey: household.tenant,
    }, { partial: true });
    await em.flush();
    return { connection, enableBanking, household };
  }

  const card = (uid: string, identificationHash?: string) => ({ cash_account_type: 'CARD', currency: 'EUR', ...(identificationHash ? { identification_hash: identificationHash } : {}), name: 'Visa Classic', uid });
  const refOf = (bank: Bank): BankConnectionRef => ({ appuserId: bank.household.appuser.appuserKey, bankConnectionKey: bank.connection.bankConnectionKey, externalId: bank.connection.externalId ?? '', provider: 'enable_banking', status: BankConnectionStatus.LINKED, tenantId: bank.household.tenant.tenantKey });
  const sync = (bank: Bank) => accountInitialSyncTransactionService.syncTransactionsForRequisition({ connection: refOf(bank), fetchWindowDays: 365 }, { em: db.em().fork(), provider });
  const rowsOf = async (household: Household) => (await db.em().fork().find(Transaction, { tenantKey: household.tenant }, { filters: false, orderBy: { transactionKey: 'asc' } }))
    .map((row) => ({ account: row.accountKey?.accountKey, amount: Number(row.settlementAmount), key: row.transactionKey }));
  const cardsOf = (household: Household) => db.em().fork().find(Account, { deletedAt: null, enableBankingConnectionKey: { $ne: null }, tenantKey: household.tenant }, { filters: false, orderBy: { accountKey: 'asc' } });

  /** The card linked and synced before hashes were stored, renamed by the person, then reconnected and answered. */
  async function reconnectAndAnswer(household: Household, answer: (cardKey: number) => ReconnectCardAnswer) {
    feeds = { 'card-old': cardFeed() };
    const first = await consent(household);
    await createInitialEnableBankingAccounts(db.em(), first.enableBanking, [card('card-old')]);
    const [linked] = await cardsOf(household);
    await db.em().fork().nativeUpdate(Account, { accountKey: linked?.accountKey }, { accountName: 'Cartão de viagem' }, { filters: false });
    await sync(first);
    const before = await rowsOf(household);

    feeds['card-new'] = cardFeed();
    const renewing = await consent(household, first);
    const held = await createInitialEnableBankingAccounts(db.em(), renewing.enableBanking, [card('card-new', 'hash-card')]);
    expect(held.questionsHeld).toBe(1);
    const question = await db.em().fork().findOneOrFail(ReconnectCardQuestion, { enableBankingConnectionKey: renewing.enableBanking }, { filters: false });
    await answerReconnectCardQuestion(db.em().fork(), question.reconnectCardQuestionKey, { appuserKey: household.appuser.appuserKey, tenantKey: household.tenant.tenantKey }, answer(linked?.accountKey ?? 0));
    return { before, cardKey: linked?.accountKey, renewing };
  }

  it('stores every transaction once when the person answers it is the same card', async () => {
    const household = await seed();
    const { before, cardKey, renewing } = await reconnectAndAnswer(household, (accountKey) => ({ accountKey, choice: 'same_card' }));
    expect(before).toHaveLength(4);

    const result = await sync(renewing);

    expect(result.transactionsCreated).toBe(0);
    expect((await cardsOf(household)).map((account) => account.accountKey)).toEqual([cardKey]);
    expect((await rowsOf(household)).map((row) => [row.key, row.account, row.amount])).toEqual(before.map((row) => [row.key, row.account, row.amount]));
  });

  it('stores the card\'s history on the new account when the person answers it is a different card', async () => {
    const household = await seed();
    const { cardKey, renewing } = await reconnectAndAnswer(household, () => ({ choice: 'different' }));

    const result = await sync(renewing);

    expect(result.transactionsCreated).toBe(4);
    const cards = await cardsOf(household);
    expect(cards.map((account) => account.accountKey)[0]).toBe(cardKey);
    expect(cards).toHaveLength(2);
  });
});
