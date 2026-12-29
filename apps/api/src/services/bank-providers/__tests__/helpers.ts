import type { EntityManager } from '@mikro-orm/postgresql';

import { AccountFinancialInstitutionProvider } from '@entity/AccountFinancialInstitution';
import { BankConnection, BankConnectionStatus } from '@entity/BankConnection';
import type { EnableBankingConnection } from '@entity/EnableBankingConnection';

import type { BankConnectionRef, BankProvider, BankProviderBalance, BankProviderTransaction, BankProviderTransactions } from '../types';

/** A linked connection ref for the sync-service tests. */
interface FakeAccountClient {
  getBalances?: () => Promise<{ balances?: BankProviderBalance[] }>;
  getDetails?: () => Promise<{ account?: { cashAccountType?: string; currency?: string; name?: string; ownerName?: string } }>;
  getMetadata?: () => Promise<{ iban?: string; institution_id?: string }>;
  getTransactions?: (input?: { country?: string; dateFrom?: string; dateTo?: string }) => Promise<BankProviderTransactions | { transactions?: BankProviderTransactions }>;
}

interface FakeClient {
  account: (accountId: string) => FakeAccountClient;
  requisition?: { getRequisitionById: (id: string) => Promise<{ accounts?: string[]; institution_id?: string; status?: string }> };
}

export function connectionRef(bankConnectionKey = 1, overrides: Partial<BankConnectionRef> = {}): BankConnectionRef {
  return {
    appuserId: 9,
    bankConnectionKey,
    externalId: 'sess-1',
    provider: 'enable_banking',
    status: BankConnectionStatus.LINKED,
    tenantId: 3,
    ...overrides,
  };
}

/**
 * Gives a stored Enable Banking connection the bank connection a sync names it by, under the same
 * number, as the start-up backfill gives every one. Its accounts may still carry the older pointer only.
 */
export async function giveBankConnection(em: EntityManager, connection: EnableBankingConnection): Promise<void> {
  connection.bankConnectionKey = em.create(BankConnection, { appuserKey: connection.appuserKey, bankConnectionKey: connection.enableBankingConnectionKey, externalId: connection.sessionId ?? connection.state, provider: 'enable_banking', status: BankConnectionStatus.LINKED, tenantKey: connection.tenantKey }, { partial: true });
  await em.flush();
  // An explicit key leaves the sequence behind. It goes well past the numbers this helper gives, so a
  // connection a test makes without one takes neither a number given here nor one given later.
  await em.getConnection().execute(`select setval(pg_get_serial_sequence('bank_connection', 'bank_connection_key'), (select max(bank_connection_key) + 1000 from bank_connection))`, [], 'all', em.getTransactionContext());
}

/**
 * Adapt the old `{account(id): {getBalances, getDetails, getMetadata, getTransactions}, requisition}`
 * fake client the sync-service tests were written against into a `BankProvider`. It keeps the
 * test fixtures readable while proving the services go through the interface.
 */
export function providerFromClient(client: FakeClient): BankProvider {
  return {
    completeConnection: () => Promise.reject(new Error('not used in sync tests')),
    getBalances: async (_connection, accountId) => (await client.account(accountId).getBalances?.())?.balances ?? [],
    getSessionStatus: () => Promise.resolve('active'),
    getTransactions: async (_connection, accountId, input) => {
      const response = await client.account(accountId).getTransactions?.(input);
      if (!response) return {};
      return 'transactions' in response && response.transactions ? response.transactions : response as BankProviderTransactions;
    },
    id: 'enable_banking',
    institutionProvider: AccountFinancialInstitutionProvider.ENABLE_BANKING,
    listAccounts: async () => {
      const requisition = await client.requisition?.getRequisitionById('sess-1') ?? {};
      const accounts = await Promise.all((requisition.accounts ?? []).map(async (accountId) => {
        const account = client.account(accountId);
        const details = (await account.getDetails?.()) ?? { account: undefined };
        const metadata = (await account.getMetadata?.()) ?? { iban: undefined, institution_id: undefined };
        return {
          cashAccountType: details.account?.cashAccountType,
          currency: details.account?.currency,
          externalId: accountId,
          iban: metadata.iban,
          institutionId: metadata.institution_id,
          name: details.account?.name,
          ownerName: details.account?.ownerName,
        };
      }));
      return { accounts, institutionId: requisition.institution_id, providerStatus: requisition.status };
    },
    listInstitutions: () => Promise.resolve([]),
    startConnection: () => Promise.reject(new Error('not used in sync tests')),
    transactionIdentity: { column: 'enableBankingTransactionId', prefix: 'enable_banking' },
  };
}

export type { BankProviderTransaction };
