import type { EntityManager } from '@mikro-orm/core';
import { renderHouseholdMemberRemovedEmail } from '@wondermoney/react-email';

import { instanceName } from '@config/instance-name';
import { AccountStandbyConnection } from '@entity/AccountStandbyConnection';
import { Appuser, AppuserAccountType } from '@entity/Appuser';
import { AppuserTenant, HouseholdRole } from '@entity/AppuserTenant';
import { BankConnection } from '@entity/BankConnection';
import { EnableBankingConnection } from '@entity/EnableBankingConnection';
import { HouseholdInvite, HouseholdInviteStatus } from '@entity/HouseholdInvite';
import { NordigenRequisition } from '@entity/NordigenRequisition';
import { PushDevice } from '@entity/PushDevice';
import { SimplefinConnection } from '@entity/SimplefinConnection';
import { Tenant } from '@entity/Tenant';
import { endAllAuthSessions } from '@service/auth/better-auth';
import { isEmailConfigured } from '@service/email/email-transport';
import { forgetConnectionLinks } from '@service/enable-banking/account-standby.service';
import { wipeAccessUrl } from '@service/simplefin/simplefin-credential';
import { accountsOnConnections, endBankWaits } from '@service/transaction/bank-wait.service';
import { lockAccounts } from '@service/transaction/transaction-lock';
import { recordTransferMatchingAfterAudienceChange } from '@service/transaction/transfer-audience.service';
import { copyLocale } from '@utils/account-language';
import { BadRequestError, ERROR_CODE, ForbiddenError, NotFoundError } from '@utils/errors';
import { fireAndForget } from '@utils/fire-and-forget';
import logger from '@utils/logger';

import { householdCan } from './household-permissions';

export interface HouseholdMemberView {
  appuserKey: number;
  emailAddress: string;
  firstName?: string;
  lastName?: string;
  role: HouseholdRole;
}

export interface RemoveMemberDeps {
  /** Ends every session of the removed person (better-auth by default). */
  endSessions?: (externalUserId: string) => Promise<void>;
}

/**
 * The person's active membership of the household, or null. `refresh` reads it from the database
 * even when the entity manager already holds it: a long-running job checks the role it has today.
 */
export function findActiveMembership(em: EntityManager, tenant: number | Tenant, appuserKey: number, options: { refresh?: boolean } = {}): Promise<AppuserTenant | null> {
  return em.findOne(
    AppuserTenant,
    { appuserKey: { appuserKey }, deletedAt: null, recordActive: true, tenantKey: typeof tenant === 'number' ? { tenantKey: tenant } : tenant },
    { populate: ['appuserKey'], refresh: options.refresh === true },
  );
}

export function ownerKeyOf(tenant: Tenant): number {
  return (tenant.ownerAppuserKey as unknown as { appuserKey: number }).appuserKey;
}

export function toMemberView(membership: AppuserTenant): HouseholdMemberView {
  return {
    appuserKey: membership.appuserKey.appuserKey,
    emailAddress: membership.appuserKey.emailAddress,
    firstName: membership.appuserKey.firstName,
    lastName: membership.appuserKey.lastName,
    role: membership.role,
  };
}

/**
 * The tenant row, locked until the transaction ends: every membership change of one household queues
 * here. Households are locked before any person's row, and several of them in ascending key order,
 * so two changes never wait on each other.
 *
 * The lock is `for no key update`: it holds off every other one, but not a row being written that
 * points at the household. Whoever writes an account's transactions holds the account and then
 * writes such rows, while a member leaving holds the household and then moves accounts. With
 * `againstInserts` it waits for those rows, and holds off new ones, to find out whether the
 * household holds any data: only for someone who then takes none of its accounts.
 */
export async function lockTenant(tx: EntityManager, tenantKey: number, { againstInserts = false }: { againstInserts?: boolean } = {}): Promise<Tenant> {
  await tx.getConnection().execute(`select 1 from tenant where tenant_key = ? for ${againstInserts ? 'update' : 'no key update'}`, [tenantKey], 'all', tx.getTransactionContext());
  return tx.findOneOrFail(Tenant, { tenantKey }, { refresh: true });
}

/**
 * The household locked by one of its members who is about to give it a bank link, or an account on
 * one, or null when they are no longer a member. Leaving ends the links it finds under the same
 * lock, so one is either there to be ended or never saved. Taken before accounts and connections.
 */
export async function lockTenantAsMember(tx: EntityManager, tenantKey: number, appuserKey: number): Promise<null | Tenant> {
  const tenant = await lockTenant(tx, tenantKey);
  return (await findActiveMembership(tx, tenant, appuserKey, { refresh: true })) ? tenant : null;
}

/**
 * Lock every household a person owns or has a membership of, in ascending key order: what deleting
 * their account does first, before it locks their own row. Inviting, joining and removing someone
 * lock the household and then touch a person's row (an invite or membership points at it), so a
 * deletion that took the person's row first could wait on them while they wait on it.
 *
 * Then the accounts the deletion may move off a bank connection it ends: the person's in every
 * household, everyone's in one they own. Whoever holds an account goes on to write rows that point
 * at the person, so these come before the person's row too.
 */
export async function lockHouseholdsOf(tx: EntityManager, appuserKey: number): Promise<void> {
  const owned = await tx.find(Tenant, { ownerAppuserKey: { appuserKey } }, { filters: false });
  const memberships = await tx.find(AppuserTenant, { appuserKey: { appuserKey } }, { filters: false });
  const keys = new Set([...owned.map((tenant) => tenant.tenantKey), ...memberships.map((membership) => membership.tenantKey.tenantKey)]);
  const ordered = [...keys].sort((a, b) => a - b);
  for (const tenantKey of ordered) await lockTenant(tx, tenantKey);
  const ownedKeys = new Set(owned.map((tenant) => tenant.tenantKey));
  for (const tenantKey of ordered) await lockServedAccounts(tx, tenantKey, ownedKeys.has(tenantKey) ? undefined : appuserKey);
}

/**
 * Lock the household's accounts that a bank connection of `appuserKey` serves (anyone's, when not
 * given), all at once and in key order (`transaction-lock.ts`): those on one, and those it stands by
 * for. Ending connections moves accounts off them one by one, in whatever order the connections come,
 * and then rebuilds the balances of those left with none ({@link revokeBankConnectionsOf}).
 */
async function lockServedAccounts(tx: EntityManager, tenantKey: number, appuserKey?: number): Promise<void> {
  const served = await tx.find(
    AccountStandbyConnection,
    { ...(appuserKey === undefined ? {} : { appuserKey: { appuserKey } }), tenantKey: { tenantKey } },
    { disableIdentityMap: true, fields: ['accountKey'], filters: false },
  );
  const connected: { account_key: number }[] = await tx.getConnection().execute(
    `select account.account_key from account
      left join enable_banking_connection own on own.enable_banking_connection_key = account.enable_banking_connection_key
      left join bank_connection linked on linked.bank_connection_key = account.bank_connection_key
      where account.tenant_key = ? and account.deleted_at is null
        and ${appuserKey === undefined ? '(own.appuser_key is not null or linked.appuser_key is not null)' : '? in (own.appuser_key, linked.appuser_key)'}`,
    [tenantKey, ...(appuserKey === undefined ? [] : [appuserKey])],
    'all',
    tx.getTransactionContext(),
  );
  await lockAccounts(tx, tenantKey, [...new Set([...served.map((row) => row.accountKey.accountKey), ...connected.map((row) => row.account_key)])]);
}

/**
 * Revoke a departing member's bank connections: the household keeps
 * the member's historical accounts/transactions, but their live bank connections are
 * soft-deleted so the household stops pulling their bank feed — the scheduled refresh
 * only picks up connections with no `deletedAt`. The Enable Banking revocation sweep closes
 * removed provider sessions without holding this transaction open for network calls. Legacy
 * requisitions are revoked too so neither provider's rows linger. A connection belongs to the
 * member who made it, so the household's other connections are untouched.
 */
export async function revokeBankConnectionsOf(em: EntityManager, tenant: Tenant, targetAppuserKey: number, now: Date): Promise<void> {
  const owner = { appuserKey: { appuserKey: targetAppuserKey }, deletedAt: null, tenantKey: tenant };
  const requisitions = await em.find(NordigenRequisition, owner, { filters: false });
  const connections = await em.find(EnableBankingConnection, owner, { filters: false });
  const bankConnections = await em.find(BankConnection, owner, { filters: false });
  // The member's SimpleFIN access is their own credential: destroyed, not just unlinked.
  const simplefinConnections = await em.find(SimplefinConnection, owner, { filters: false });
  for (const connection of simplefinConnections) wipeAccessUrl(connection);
  for (const revoked of [...requisitions, ...connections, ...bankConnections, ...simplefinConnections]) {
    revoked.deletedAt = now;
  }
  // Their undecided offers (which carry an IBAN) and the household accounts their connections
  // stood by for go too: a member who left serves no account.
  const enableBankingConnectionKeys = connections.map((connection) => connection.enableBankingConnectionKey);
  const accounts = await accountsOnConnections(em, tenant.tenantKey, { bankConnectionKeys: bankConnections.map((connection) => connection.bankConnectionKey), enableBankingConnectionKeys });
  await forgetConnectionLinks(em, enableBankingConnectionKeys);
  // The accounts no other member's connection took over have no bank to wait for any more.
  await em.flush();
  await endBankWaits(em, tenant.tenantKey, accounts);
}

/**
 * Revoke pending invites, and expired ones, which could be sent again: every one of a household
 * (`tenant` alone), or those one person sent (`sentBy`), in one household or in all of them. An
 * invite admits someone into the household as it is when they accept, so it ends with the
 * household, and with its sender's place in it.
 */
export async function revokePendingInvites(em: EntityManager, scope: { sentBy: number; tenant?: Tenant } | { tenant: Tenant }): Promise<void> {
  await em.nativeUpdate(
    HouseholdInvite,
    {
      status: { $in: [HouseholdInviteStatus.PENDING, HouseholdInviteStatus.EXPIRED] },
      ...('sentBy' in scope ? { inviterAppuserKey: { appuserKey: scope.sentBy } } : {}),
      ...(scope.tenant ? { tenantKey: scope.tenant } : {}),
    },
    { status: HouseholdInviteStatus.REVOKED },
  );
}

/**
 * A manager removes a member below them, or a member leaves (self). The owner cannot be removed
 * or leave (they anchor the household — dissolving it is account deletion). The member's data
 * stays; their bank connections and the invites they sent are revoked. A removed person — not one
 * who leaves, whose own client signs out — is also signed out everywhere and their phones stop
 * getting this household's notifications. The household's transfers are matched again once it has
 * committed (recorded in the same transaction): they no longer count among who sees the private
 * accounts they own or have a share in.
 */
export async function leaveOrRemoveMember(
  em: EntityManager,
  tenant: Tenant,
  requester: Appuser,
  requesterRole: HouseholdRole | undefined,
  targetAppuserKey: number,
  deps: RemoveMemberDeps = {},
): Promise<void> {
  const isSelf = requester.appuserKey === targetAppuserKey;
  const { removed, removedAt } = await em.transactional(async (tx) => {
    const locked = await lockTenant(tx, tenant.tenantKey);
    if (targetAppuserKey === ownerKeyOf(locked)) {
      throw new BadRequestError('The household owner cannot be removed. Transfer ownership first, or delete your account to dissolve the household.');
    }
    const membership = await findActiveMembership(tx, locked, targetAppuserKey);
    if (!isSelf && !householdCan(requesterRole, { kind: 'removeMember', role: membership?.role ?? HouseholdRole.ADMIN })) {
      throw new ForbiddenError('You can only remove people whose role is below yours.', ERROR_CODE.HOUSEHOLD_ROLE_REQUIRED);
    }
    if (!membership) throw new NotFoundError('Household member not found');
    await lockServedAccounts(tx, locked.tenantKey, targetAppuserKey);

    const now = new Date();
    membership.weeklyDevice = null;
    membership.recordActive = false;
    membership.deletedAt = now;
    await revokeBankConnectionsOf(tx, locked, targetAppuserKey, now);
    // Push devices before invites, the order the person's own account deletion takes them in.
    if (!isSelf) await tx.nativeDelete(PushDevice, { appuserKey: { appuserKey: targetAppuserKey } });
    // Nobody comes back, or brings someone in, through an invite they sent before they went.
    await revokePendingInvites(tx, { sentBy: targetAppuserKey, tenant: locked });
    await tx.flush();
    // Who sees the private accounts they own or have a share in changed: the household's transfer
    // pairs are matched again once this commits.
    await recordTransferMatchingAfterAudienceChange(tx, { tenantKey: locked.tenantKey });
    return { removed: membership.appuserKey, removedAt: now };
  });

  if (!isSelf) {
    let signedOut = false;
    if (removed.externalUserId) {
      const endSessions = deps.endSessions ?? endAllAuthSessions;
      try {
        await endSessions(removed.externalUserId);
        signedOut = true;
      } catch (error) {
        // The membership is already gone, so every request they make is refused; only the sign-out is late.
        logger.error({ appuserKey: removed.appuserKey, error }, 'Could not end the sessions of a removed household member');
      }
    }
    sendMemberRemovedEmail(tenant.tenantKey, removed, removedAt, signedOut);
  }
}

/**
 * Inform a member who was removed by an owner or admin that they lost access and were signed out.
 * Never sent when a member leaves voluntarily, for the demo account, or when no email provider is
 * configured; never fails the removal itself.
 */
function sendMemberRemovedEmail(tenantKey: number, member: Appuser, removedAt: Date, signedOut: boolean): void {
  if (member.accountType === AppuserAccountType.DEMO) return;
  if (!member.recordActive || member.deletedAt || !member.emailAddress) return;
  if (!isEmailConfigured()) {
    logger.info({ appuserKey: member.appuserKey, tenantKey }, 'Household member removed email not sent: no email provider is configured');
    return;
  }
  const firstName = member.firstName?.trim();
  const emailAddress = member.emailAddress;
  const language = member.language;
  const appuserKey = member.appuserKey;
  const send = async () => {
    const { sendRenderedEmail } = await import('@service/email/email');
    const rendered = await renderHouseholdMemberRemovedEmail({
      brandName: instanceName(),
      ...(firstName ? { firstName } : {}),
      language: copyLocale(language),
      signedOut,
    });
    const outcome = await sendRenderedEmail({
      headers: {},
      html: rendered.html,
      idempotencyKey: `household-member-removed/${tenantKey}/${appuserKey}/${removedAt.toISOString()}`,
      subject: rendered.subject,
      text: rendered.text,
      to: { email: emailAddress, ...(firstName ? { name: firstName } : {}) },
    });
    if (outcome.type === 'rejected') {
      logger.warn({ appuserKey, errorCode: outcome.errorCode, tenantKey }, 'Household member removed email refused by the email provider');
    } else if (outcome.type === 'unknown') {
      logger.warn({ appuserKey, tenantKey }, 'Household member removed email: the email provider did not say whether it was sent');
    }
    return outcome;
  };
  fireAndForget(send(), { appuserKey, scope: 'household-member-removed', tenantKey });
}

/**
 * Change another member's role. A manager changes only roles below their own, to a role below
 * their own; nobody changes their own role, and `owner` moves only by transfer.
 */
export async function changeMemberRole(
  em: EntityManager,
  tenant: Tenant,
  actor: Appuser,
  actorRole: HouseholdRole | undefined,
  targetAppuserKey: number,
  role: HouseholdRole,
): Promise<HouseholdMemberView> {
  if (actor.appuserKey === targetAppuserKey) {
    throw new ForbiddenError("You can't change your own role.", ERROR_CODE.HOUSEHOLD_ROLE_REQUIRED);
  }
  return em.transactional(async (tx) => {
    const locked = await lockTenant(tx, tenant.tenantKey);
    const membership = await findActiveMembership(tx, locked, targetAppuserKey);
    if (!householdCan(actorRole, { from: membership?.role ?? HouseholdRole.OWNER, kind: 'changeRole', to: role })) {
      throw new ForbiddenError('You can only change the roles of people below you, to a role below yours.', ERROR_CODE.HOUSEHOLD_ROLE_REQUIRED);
    }
    if (!membership) throw new NotFoundError('Household member not found');
    if (role === HouseholdRole.VIEWER) membership.weeklyDevice = null;
    membership.role = role;
    await tx.flush();
    return toMemberView(membership);
  });
}

/**
 * The owner hands the household to another member: `Tenant.ownerAppuserKey` and both roles change
 * in one transaction, so the household always has exactly one owner. The old owner stays as admin.
 */
export async function transferOwnership(em: EntityManager, tenant: Tenant, actor: Appuser, targetAppuserKey: number): Promise<void> {
  if (actor.appuserKey === targetAppuserKey) {
    throw new BadRequestError('You already own this household.');
  }
  await em.transactional(async (tx) => {
    const locked = await lockTenant(tx, tenant.tenantKey);
    const current = await findActiveMembership(tx, locked, actor.appuserKey);
    if (ownerKeyOf(locked) !== actor.appuserKey || current?.role !== HouseholdRole.OWNER) {
      throw new ForbiddenError('Only the household owner can transfer ownership.', ERROR_CODE.HOUSEHOLD_OWNER_REQUIRED);
    }
    const next = await findActiveMembership(tx, locked, targetAppuserKey);
    if (!next) throw new NotFoundError('Household member not found');

    locked.ownerAppuserKey = next.appuserKey;
    current.role = HouseholdRole.ADMIN;
    next.role = HouseholdRole.OWNER;
    await tx.flush();
  });
}

/**
 * Owner account deletion: tear down the household — revoke its pending invites, deactivate every
 * OTHER member of each tenant this user owns and revoke their bank connections. A dissolved
 * household admits nobody: it waits, empty, for its erasure. The household's lock orders this
 * against an invite being sent or accepted at the same moment; the deletion has already taken it
 * (`lockHouseholdsOf`), and the owner is checked again under it.
 * The deleted user's own memberships and bank connections, in every household, are the
 * account-deletion service's (`deleteWonderMoneyAccount`). Runs inside the deletion
 * transaction (no flush here).
 */
export async function tearDownHouseholdOnOwnerDeletion(em: EntityManager, ownerAppuserKey: number, now: Date): Promise<void> {
  const ownedTenants = await em.find(Tenant, { ownerAppuserKey: { appuserKey: ownerAppuserKey } }, { orderBy: { tenantKey: 'ASC' } });
  for (const owned of ownedTenants) {
    const tenant = await lockTenant(em, owned.tenantKey);
    if (ownerKeyOf(tenant) !== ownerAppuserKey) continue;
    await revokePendingInvites(em, { tenant });
    const otherMemberships = await em.find(
      AppuserTenant,
      { appuserKey: { appuserKey: { $ne: ownerAppuserKey } }, deletedAt: undefined, recordActive: true, tenantKey: tenant },
      { populate: ['appuserKey'] },
    );
    for (const membership of otherMemberships) {
      membership.weeklyDevice = null;
      membership.recordActive = false;
      membership.deletedAt = now;
      await revokeBankConnectionsOf(em, tenant, membership.appuserKey.appuserKey, now);
    }
  }
}
