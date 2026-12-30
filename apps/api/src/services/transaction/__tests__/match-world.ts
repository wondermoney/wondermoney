import { RequestContext } from '@mikro-orm/core';

import { addAccount, addMerchant, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import type { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { DI } from '@app/database/di';
import { Account } from '@entity/Account';
import { HouseholdRole } from '@entity/AppuserTenant';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { EnableBankingCredential } from '@entity/EnableBankingCredential';
import { Loan } from '@entity/Loan';
import { LoanRepaymentLink } from '@entity/LoanRepaymentLink';
import { Transaction } from '@entity/Transaction';
import { TransactionType } from '@entity/TransactionType';
import syncService, { type BankSyncTransaction } from '@service/account/account-initial-sync-transaction.service';
import { connectionRef, giveBankConnection, providerFromClient } from '@service/bank-providers/__tests__/helpers';
import { LoanAllocationSource, LoanAmortizationMethod, LoanPaymentFrequency, LoanRateType, LoanStatus, LoanType } from '@service/loan/loan-types';

import { transactionCreationService, type TransactionData } from '../transaction-creation.service';
import { listTransactions, type TransactionListRequest } from '../transaction-list.service';

/** Midnight UTC, `offset` days from today: the sync only looks at recent pending rows. */
export const day = (offset: number) => new Date(new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10));
const iso = (offset: number) => day(offset).toISOString().slice(0, 10);

/** A card payment as the bank sends it; `id` is its `entry_reference`. */
export const bankRow = (id: string, amount: number, offset: number, name = 'Continente', extra: Partial<BankSyncTransaction> = {}): BankSyncTransaction => ({
  bookingDate: iso(offset), creditDebitIndicator: amount < 0 ? 'debit' : 'credit', entryReference: id, remittanceInformationUnstructured: `${name} text`,
  ...(amount < 0 ? { creditorName: name } : { debtorName: name }), transactionAmount: { amount: String(amount), currency: 'EUR' }, ...extra,
});

/** A bank-connected account holding 1000, whose entries are typed and whose bank rows are synced by the code that does it in the app. */
export type MatchWorld = Awaited<ReturnType<typeof matchWorld>>;

export async function matchWorld(db: ReturnType<typeof useTestDatabase>) {
  const em = db.em();
  const household: Household = await seedHousehold(em);
  for (const name of ['DEPOSIT', 'PAYMENT', 'TRANSFER_IN', 'TRANSFER_OUT']) if (!(await em.findOne(TransactionType, { name }))) em.create(TransactionType, { displayName: name, name }, { partial: true });
  const { appuser, tenant } = household;
  const credential = em.create(EnableBankingCredential, { applicationId: `app-${appuser.appuserKey}`, appuserKey: appuser, encryptionKeyVersion: 1, privateKeyAuthTag: 'tag', privateKeyCiphertext: 'cipher', privateKeyIv: 'iv', tenantKey: tenant }, { partial: true });
  const connection = em.create(EnableBankingConnection, { accessValidUntil: new Date(Date.now() + 1e9), appuserKey: appuser, aspspCountry: 'PT', aspspName: 'Bank', enableBankingCredentialKey: credential, sessionId: `s-${tenant.tenantKey}`, state: `s-${tenant.tenantKey}`, status: EnableBankingConnectionStatus.LINKED, tenantKey: tenant }, { partial: true });
  await em.flush();
  await giveBankConnection(em, connection);
  const account = await addAccount(em, household, { appuserCurrencyBalance: 1000, balance: 1000, name: 'Synced' });
  Object.assign(account, { accountId: `acc-${tenant.tenantKey}`, balanceIncludesPending: false, enableBankingConnectionKey: connection });
  const merchant = await addMerchant(em, household, 'Continente');
  await em.flush();
  const actor = { appuserKey: appuser.appuserKey, householdRole: HouseholdRole.OWNER, tenantKey: tenant.tenantKey };

  const typeKey = async (name: string) => (await db.em().findOneOrFail(TransactionType, { name })).transactionTypeKey;
  const find = (where: object) => db.em().findOne(Transaction, { tenantKey: tenant, ...where }, { filters: false, populate: ['transactionStatusKey', 'transactionTypeKey', 'transactionMerchantKey'] });
  return {
    account,
    actor,
    /** The live rows of the account, oldest first. */
    balance: async () => (await db.em().findOneOrFail(Account, { accountKey: account.accountKey }, { filters: false })).balance,
    byBankId: (id: string) => find({ enableBankingTransactionId: id }),
    live: () => db.em().find(Transaction, { accountKey: account, deletedAt: null }, { filters: false, orderBy: { transactionDate: 'ASC', transactionKey: 'ASC' }, populate: ['transactionStatusKey'] }),
    /** Type an entry in, as its own request. Returns its key. */
    enter: async (amount: number, offset: number, data: Partial<TransactionData> & { type?: string } = {}) => {
      const { type = amount < 0 ? 'PAYMENT' : 'DEPOSIT', ...rest } = data;
      const transactionTypeId = await typeKey(type);
      const created = await RequestContext.create(DI.em, () => transactionCreationService.createTransaction({
        accountId: account.accountKey, appuserKey: appuser.appuserKey, enteredByHand: true, settlementAmount: Math.abs(amount), settlementCurrencyId: household.currency.currencyKey,
        transactionDate: day(offset), transactionMerchantName: 'Continente', transactionTypeId, ...rest,
      }));
      return created.transactionKey;
    },
    household,
    list: (overrides: Partial<TransactionListRequest> = {}) => RequestContext.create(DI.em, () => listTransactions({ filters: {}, householdRole: HouseholdRole.OWNER, limit: 100, scope: { accountKey: account.accountKey }, tenantKey: tenant.tenantKey, viewerAppuserKey: appuser.appuserKey, ...overrides })),
    merchant,
    /** Link the row to a loan as a repayment of it all. Returns the date that repayment then has. */
    repayLoan: async (transactionKey: number) => {
      const own = db.em();
      const row = await own.findOneOrFail(Transaction, { transactionKey }, { filters: false });
      const amount = Math.abs(row.settlementAmount ?? 0);
      const loan = own.create(Loan, { amortizationMethod: LoanAmortizationMethod.FRENCH, annualInterestRateBps: 500, currencyKey: household.currency, includeInNetWorth: true, name: 'Car', openingBalanceDate: day(-300), openingPrincipalBalance: 1000, ownerAppuserKey: appuser, paymentFrequency: LoanPaymentFrequency.MONTHLY, rateType: LoanRateType.FIXED, status: LoanStatus.ACTIVE, tenantKey: tenant, type: LoanType.AUTO_LOAN }, { partial: true });
      const link = own.create(LoanRepaymentLink, { allocationSource: LoanAllocationSource.MANUAL, feeAmount: 0, interestAmount: 0, linkedByAppuserKey: appuser, loanKey: loan, paymentDate: row.transactionDate!, principalAmount: amount, tenantKey: tenant, totalPaymentAmount: amount, transactionKey: row }, { partial: true });
      await own.flush();
      return async () => (await db.em().findOneOrFail(LoanRepaymentLink, { loanRepaymentLinkKey: link.loanRepaymentLinkKey }, { filters: false })).paymentDate;
    },
    row: async (transactionKey: number) => { const row = await find({ transactionKey }); if (!row) throw new Error('No such transaction'); return row; },
    /** `withoutBalance`: the bank gave no balance this time, so one is worked out from the rows. */
    sync: (booked: BankSyncTransaction[], pending: BankSyncTransaction[] = [], { balance, withoutBalance = false }: { balance?: number; withoutBalance?: boolean } = {}) => syncService.syncTransactionsForRequisition(
      { connection: connectionRef(connection.enableBankingConnectionKey, { appuserId: appuser.appuserKey, tenantId: tenant.tenantKey }), fetchWindowDays: 60, ...(withoutBalance ? { staleBalanceAccountIds: [account.accountId ?? ''] } : {}) },
      { bankBalances: balance == null ? undefined : new Map([[account.accountKey, { balance }]]), em: db.em(), provider: providerFromClient({ account: () => ({ getTransactions: () => Promise.resolve({ transactions: { booked, pending } }) }) }), reportAccountFailure: () => undefined },
    ),
  };
}
