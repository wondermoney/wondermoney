import { LockMode, raw } from '@mikro-orm/core';
import type { EntityManager } from '@mikro-orm/postgresql';
import { transactionImport } from '@wondermoney/shared';
import { z } from 'zod';

import type { TenantContext } from '@app/database/filters/tenant-filter';
import { Account } from '@entity/Account';
import { BankConnectionStatus } from '@entity/BankConnection';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { Transaction } from '@entity/Transaction';
import { lockTenant } from '@service/household/household-membership.service';
import { OperationSecretService } from '@service/operations/operation-secret.service';
import { bankDateOf, bankDateSql } from '@service/transaction/bank-transaction-date';
import { ConflictError, NotFoundError } from '@utils/errors';

import { type ConfirmedBankAccountMigration, createInitialEnableBankingAccounts, lockAccountsOfLinksBy } from './enable-banking-initial-accounts.service';

const REVIEW_LIFETIME_MS = 24 * 60 * 60 * 1000;
const sessionAccount = z.object({
  account_id: z.object({ iban: z.string().nullish().transform((iban) => iban ?? undefined) }).nullish().transform((id) => id ?? undefined),
  cash_account_type: z.string().nullish().transform((type) => type ?? undefined),
  currency: z.string().length(3),
  identification_hash: z.string().nullish().transform((hash) => hash ?? undefined),
  name: z.string().nullish().transform((name) => name ?? undefined),
  uid: z.string().trim().min(1),
});

export type LegacyBankMigrationDecision =
  | { accountKey: number; action: 'link'; candidate: number; historyThrough: null | string }
  | { action: 'add' | 'skip'; candidate: number };
type SessionAccount = z.output<typeof sessionAccount>;

/** Commits the chosen links and consumes the pending review together, before the first sync. */
export async function completeLegacyBankMigration(em: EntityManager, scope: TenantContext, key: number, decisions: readonly LegacyBankMigrationDecision[]) {
  return em.transactional(async (tx) => {
    // Before the connection and the accounts, as everyone who puts an account on a connection does.
    await lockTenant(tx, scope.tenantKey);
    await lockAccountsOfLinksBy(tx, scope);
    const connection = await findConnection(tx, scope, key, true);
    if (connection.status === EnableBankingConnectionStatus.LINKED) {
      return { accountsLinked: await tx.count(Account, { deletedAt: null, enableBankingConnectionKey: connection, tenantKey: { tenantKey: scope.tenantKey } }), bankConnectionKey: connection.bankConnectionKey?.bankConnectionKey };
    }
    const { accessValidUntil, accounts: incoming } = await pendingAccounts(tx, connection);
    const legacy = await legacyAccounts(tx, scope, true);
    const review = await buildReview(tx, legacy, incoming, scope.tenantKey);
    const unique = new Map(decisions.map((decision) => [decision.candidate, decision]));
    if (unique.size !== incoming.length || decisions.length !== incoming.length) throw new ConflictError('Choose what to do with each bank account');

    const migration = new Map<string, ConfirmedBankAccountMigration>();
    const linked = new Set<number>();
    const selected: SessionAccount[] = [];
    for (const [index, account] of incoming.entries()) {
      const decision = unique.get(index);
      const options = review[index];
      if (!decision || !options) throw new ConflictError('Choose what to do with each bank account');
      if (decision.action === 'skip') continue;
      if (decision.action === 'add' && options.candidates.some((candidate) => candidate.sameIban)) {
        throw new ConflictError('This account already has GoCardless history. Link that history or skip the account.');
      }
      if (decision.action === 'link') {
        const match = options.candidates.find((candidate) => candidate.accountKey === decision.accountKey);
        const hasExactMatch = options.candidates.some((candidate) => candidate.sameIban);
        if (!match || (hasExactMatch && !match.sameIban) || linked.has(match.accountKey) || match.historyThrough !== decision.historyThrough) {
          throw new ConflictError('The selected account or its history changed. Review the current options again.');
        }
        linked.add(match.accountKey);
        migration.set(account.uid, match);
      }
      selected.push(account);
    }
    if (selected.length === 0) throw new ConflictError('Choose at least one account to finish connecting the bank');

    const result = await createInitialEnableBankingAccounts(tx, connection, selected, { migration });
    if (result.accountsSkipped > 0) throw new ConflictError('A selected account could not be connected');
    await tx.getRepository(EnableBankingConnection).changeToLinked(connection, connection.sessionId, accessValidUntil, connection.maxConsentValiditySeconds);
    await new OperationSecretService(tx).discard([reviewSecretKey(key)]);
    return { accountsLinked: result.accountsCreated, bankConnectionKey: connection.bankConnectionKey?.bankConnectionKey };
  });
}

export async function getLegacyBankMigration(em: EntityManager, scope: TenantContext, key: number) {
  const connection = await findConnection(em, scope, key);
  if (connection.status === EnableBankingConnectionStatus.LINKED) {
    return { accounts: [], bankName: connection.aspspName, status: 'linked' as const };
  }
  const { accounts: incoming } = await pendingAccounts(em, connection);
  const accounts = await buildReview(em, await legacyAccounts(em, scope), incoming, scope.tenantKey);
  return { accounts, bankName: connection.aspspName, status: 'review' as const };
}

export async function legacyBankMigrationOverview(em: EntityManager, scope: TenantContext) {
  const [accounts, reviews] = await Promise.all([
    legacyAccounts(em, scope),
    em.find(EnableBankingConnection, {
      ...connectionScope(scope), accessValidUntil: { $gt: new Date() }, sessionId: { $ne: null }, status: EnableBankingConnectionStatus.AUTHORIZED,
    }, { orderBy: { createdAt: 'DESC' } }),
  ]);
  const secrets = new OperationSecretService(em);
  const pending = [];
  for (const review of reviews) {
    if (await secrets.read(reviewSecretKey(review.enableBankingConnectionKey))) {
      pending.push({ bankName: review.aspspName, connectionKey: review.enableBankingConnectionKey });
    }
  }
  return { legacyAccountCount: accounts.length, pending };
}

/** Keeps the bank response short-lived and encrypted while the authenticated owner reviews it. */
export async function stageLegacyBankMigration(em: EntityManager, connection: EnableBankingConnection, session: {
  accessValidUntil: Date; accounts: unknown[]; sessionId: string;
}): Promise<boolean> {
  const tenantKey = connection.tenantKey?.tenantKey;
  if (!tenantKey || connection.reconnectsEnableBankingConnectionKey) return false;
  const scope = { appuserKey: connection.appuserKey.appuserKey, tenantKey };
  if ((await legacyAccounts(em, scope)).length === 0) return false;
  const byUid = new Map<string, SessionAccount>();
  for (const row of session.accounts) {
    const parsed = sessionAccount.safeParse(row);
    if (parsed.success) byUid.set(parsed.data.uid, parsed.data);
  }
  if (byUid.size === 0) return false;
  if (!Number.isFinite(session.accessValidUntil.getTime()) || session.accessValidUntil <= new Date()) throw new ConflictError('This bank consent has expired');

  return em.transactional(async (tx) => {
    const fresh = await findConnection(tx, scope, connection.enableBankingConnectionKey, true);
    if (fresh.status === EnableBankingConnectionStatus.AUTHORIZED && fresh.sessionId) return true;
    if (![EnableBankingConnectionStatus.AUTHORIZED, EnableBankingConnectionStatus.CREATED].includes(fresh.status)) {
      throw new ConflictError('This bank connection is no longer pending');
    }
    await new OperationSecretService(tx).put(
      reviewSecretKey(fresh.enableBankingConnectionKey), JSON.stringify([...byUid.values()]),
      new Date(Math.min(session.accessValidUntil.getTime(), Date.now() + REVIEW_LIFETIME_MS)),
    );
    fresh.status = EnableBankingConnectionStatus.AUTHORIZED;
    fresh.sessionId = session.sessionId;
    fresh.accessValidUntil = session.accessValidUntil;
    if (fresh.bankConnectionKey) {
      fresh.bankConnectionKey.status = BankConnectionStatus.AUTHORIZED;
      fresh.bankConnectionKey.externalId = session.sessionId;
      fresh.bankConnectionKey.accessValidUntil = session.accessValidUntil;
    }
    await tx.flush();
    return true;
  });
}

async function buildReview(em: EntityManager, legacy: Account[], incoming: SessionAccount[], tenantKey: number) {
  const old = await Promise.all(legacy.map(async (account) => {
    // By the bank's date: it is what later syncs leave out, so a date a person chose must not move it.
    const latest = await em.findOne(Transaction, {
      accountKey: account,
      deletedAt: null,
      tenantKey: { tenantKey },
      transactionDate: { $ne: null },
      transactionStatusKey: { name: { $in: ['BOOKED', 'PENDING'] } },
    }, { fields: ['bankTransactionDate', 'transactionDate'], filters: false, orderBy: { [raw((alias) => bankDateSql(`"${alias}"`))]: 'DESC' } });
    const iban = transactionImport.normalizeIban(account.accountNumber);
    return {
      accountKey: account.accountKey,
      accountName: account.accountName || null,
      currency: account.currencyKey.code,
      historyThrough: (latest ? bankDateOf(latest) : undefined)?.toISOString().slice(0, 10) ?? null,
      iban,
      lastFour: iban?.slice(-4) ?? account.accountNumber?.trim().match(/\d{4}$/)?.[0] ?? null,
    };
  }));
  return incoming.map((account) => {
    const iban = transactionImport.normalizeIban(account.account_id?.iban);
    const candidates = old.flatMap(({ iban: oldIban, ...candidate }) => {
      if (candidate.currency !== account.currency || (iban && oldIban && iban !== oldIban)) return [];
      return [{ ...candidate, sameIban: Boolean(iban && iban === oldIban) }];
    });
    const exact = candidates.filter((candidate) => candidate.sameIban);
    return {
      candidates,
      currency: account.currency,
      lastFour: iban?.slice(-4) ?? null,
      name: account.name ?? null,
      suggestedAccountKey: exact.length === 1 ? exact[0]?.accountKey ?? null : null,
    };
  });
}

function connectionScope(scope: TenantContext) {
  return { appuserKey: { appuserKey: scope.appuserKey }, deletedAt: null, tenantKey: { tenantKey: scope.tenantKey } };
}

async function findConnection(em: EntityManager, scope: TenantContext, key: number, lock = false) {
  const connection = await em.findOne(EnableBankingConnection, { ...connectionScope(scope), enableBankingConnectionKey: key }, {
    ...(lock ? { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true } : {}),
    // eslint-disable-next-line no-restricted-syntax -- Locked on purpose: the two rows are one link, changed together here, and only its own accounts and syncs point at them.
    populate: ['bankConnectionKey'],
    strategy: 'select-in',
  });
  if (!connection) throw new NotFoundError('Bank connection not found');
  return connection;
}

async function legacyAccounts(em: EntityManager, scope: TenantContext, refresh = false) {
  return em.find(Account, {
    accountOwnerAppuserKey: { appuserKey: scope.appuserKey }, closed: false, deletedAt: null, enableBankingConnectionKey: null,
    nordigenRequisitionKey: { $ne: null }, tenantKey: { tenantKey: scope.tenantKey },
  }, { filters: false, orderBy: { accountKey: 'ASC' }, populate: ['currencyKey'], refresh, strategy: 'select-in' });
}

async function pendingAccounts(em: EntityManager, connection: EnableBankingConnection) {
  if (connection.status !== EnableBankingConnectionStatus.AUTHORIZED || !connection.sessionId || !connection.accessValidUntil || connection.accessValidUntil <= new Date()) {
    throw new ConflictError('This bank connection is no longer waiting for review');
  }
  const staged = await new OperationSecretService(em).read(reviewSecretKey(connection.enableBankingConnectionKey));
  if (!staged) throw new ConflictError('This bank connection review has expired. Connect your bank again.');
  return { accessValidUntil: connection.accessValidUntil, accounts: z.array(sessionAccount).parse(JSON.parse(staged)) };
}

function reviewSecretKey(connectionKey: number) {
  return `legacy-bank-migration:${connectionKey}`;
}
