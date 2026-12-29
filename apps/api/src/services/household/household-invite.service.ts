import { randomUUID } from 'node:crypto';

import { type EntityManager, LockMode } from '@mikro-orm/core';
import { renderHouseholdInviteAcceptedEmail, renderHouseholdInviteEmail } from '@wondermoney/react-email';

import { householdMaxMembers } from '@config/household';
import { instanceName } from '@config/instance-name';
import { Appuser, AppuserAccountType } from '@entity/Appuser';
import { AppuserTenant, HouseholdRole } from '@entity/AppuserTenant';
import { HouseholdInvite, HouseholdInviteStatus } from '@entity/HouseholdInvite';
import { Tenant } from '@entity/Tenant';
import { sendRenderedEmail } from '@service/email/email';
import { isEmailConfigured } from '@service/email/email-transport';
import { recordTransferMatchingAfterAudienceChange } from '@service/transaction/transfer-audience.service';
import { accountLocale, copyLocale } from '@utils/account-language';
import { FRONTEND_URL } from '@utils/constants';
import { BadRequestError, ConflictError, ERROR_CODE, ForbiddenError, NotFoundError } from '@utils/errors';
import { fireAndForget } from '@utils/fire-and-forget';
import logger from '@utils/logger';

import { findActiveMembership, type HouseholdMemberView, lockTenant, ownerKeyOf, revokeBankConnectionsOf, revokePendingInvites, toMemberView } from './household-membership.service';
import { householdCan } from './household-permissions';

const INVITE_TTL_DAYS = 7;
const INVITE_TTL_MS = INVITE_TTL_DAYS * 24 * 60 * 60 * 1000;

/** An expired invite can be sent again, whether or not anyone has opened its link and had it marked so. */
const RESENDABLE = [HouseholdInviteStatus.EXPIRED, HouseholdInviteStatus.PENDING];

const normalizeEmail = (email: string) => email.toLowerCase().trim();
// 64 hex chars — opaque, unguessable, single-use.
const generateToken = () => `${randomUUID().replaceAll('-', '')}${randomUUID().replaceAll('-', '')}`;

export interface HouseholdView {
  /** `HOUSEHOLD_MAX_MEMBERS`: members and pending invites together never exceed it. */
  maxMembers: number;
  /** Every active member, the owner first, then in the order they joined. */
  members: HouseholdMemberView[];
  /**
   * The first of `pendingInvites`, in the shape clients from before roles read. Deprecated: kept
   * for one release so older mobile builds keep working; remove it after that.
   */
  pendingInvite: null | { email: string; expiresAt: Date; householdInviteKey: number };
  /** Every pending, unexpired invite, newest first. */
  pendingInvites: PendingInviteView[];
  /** The caller, so a client can tell which member is "you". */
  viewerAppuserKey: number;
}

export interface InviteValidationView {
  email: string;
  expiresAt: Date;
  /** The household's name, when it has one. */
  householdName: null | string;
  inviterName: null | string;
  role: HouseholdRole;
}

export interface PendingInviteView {
  email: string;
  expiresAt: Date;
  householdInviteKey: number;
  role: HouseholdRole;
}

/**
 * Invite someone into the household with a role. Owners and admins invite, each only for roles
 * below their own. The seat count and the insert run under the household's lock, so two invites
 * sent at once cannot both take the last seat.
 */
export async function createHouseholdInvite(
  em: EntityManager,
  inviter: Appuser,
  inviterRole: HouseholdRole | undefined,
  tenant: Tenant,
  email: string,
  role: HouseholdRole = HouseholdRole.MEMBER,
): Promise<HouseholdInvite> {
  if (!householdCan(inviterRole, { kind: 'invite', role })) {
    throw new ForbiddenError('You can only invite people with a role below yours.', ERROR_CODE.HOUSEHOLD_ROLE_REQUIRED);
  }
  const normalizedEmail = normalizeEmail(email);
  if (normalizedEmail === normalizeEmail(inviter.emailAddress)) {
    throw new BadRequestError("You can't invite yourself.");
  }
  const existing = await em.getRepository(Appuser).getUserByEmail(normalizedEmail);
  // The demo account is shared and read-only: it never joins a household.
  if (existing?.accountType === AppuserAccountType.DEMO) {
    throw new BadRequestError('This account cannot join a household.');
  }

  const invite = await em.transactional(async (tx) => {
    const locked = await lockTenant(tx, tenant.tenantKey);
    if (!householdCan(await roleUnderLock(tx, locked, inviter), { kind: 'invite', role })) {
      throw new ForbiddenError('You can only invite people with a role below yours.', ERROR_CODE.HOUSEHOLD_ROLE_REQUIRED);
    }
    await assertSeatFor(tx, locked, normalizedEmail, existing, await pendingInvitesOf(tx, locked));
    const created = tx.create(HouseholdInvite, {
      emailAddress: normalizedEmail,
      expiresAt: new Date(Date.now() + INVITE_TTL_MS),
      inviterAppuserKey: inviter,
      role,
      status: HouseholdInviteStatus.PENDING,
      tenantKey: locked,
      token: generateToken(),
    }, { partial: true });
    await tx.flush();
    return created;
  });

  sendInviteEmail(normalizedEmail, inviter, invite.token);
  return invite;
}

export async function getHousehold(em: EntityManager, tenant: Tenant, viewerAppuserKey: number): Promise<HouseholdView> {
  const memberships = await em.getRepository(AppuserTenant).find(
    { deletedAt: null, recordActive: true, tenantKey: tenant },
    { orderBy: { appuserTenantKey: 'ASC' }, populate: ['appuserKey'] },
  );
  const isOwner = (member: HouseholdMemberView) => Number(member.role === HouseholdRole.OWNER);
  const members = memberships.map(toMemberView).sort((a, b) => isOwner(b) - isOwner(a));
  const pendingInvites = (await pendingInvitesOf(em, tenant))
    .sort((a, b) => b.householdInviteKey - a.householdInviteKey)
    .map((invite) => ({ email: invite.emailAddress, expiresAt: invite.expiresAt, householdInviteKey: invite.householdInviteKey, role: invite.role }));
  const first = pendingInvites[0];
  return {
    maxMembers: householdMaxMembers(),
    members,
    pendingInvite: first ? { email: first.email, expiresAt: first.expiresAt, householdInviteKey: first.householdInviteKey } : null,
    pendingInvites,
    viewerAppuserKey,
  };
}

/**
 * Public, pre-signup validation for the /join page. Given only the token,
 * returns who invited them and the invited email (so the UI can greet the
 * invitee and lock the email field). Throws if the token is unknown, already
 * used, or expired. Expired tokens are lazily marked EXPIRED.
 */
export async function getInviteForValidation(em: EntityManager, token: string): Promise<InviteValidationView> {
  const invite = await em.getRepository(HouseholdInvite).findOne(
    { deletedAt: null, token },
    { populate: ['inviterAppuserKey', 'tenantKey'] },
  );
  if (invite?.status !== HouseholdInviteStatus.PENDING) {
    throw new BadRequestError('This invitation is invalid or has already been used.');
  }
  if (invite.expiresAt.getTime() <= Date.now()) {
    await markExpired(em, invite);
    throw new BadRequestError('This invitation has expired.');
  }
  return {
    email: invite.emailAddress,
    expiresAt: invite.expiresAt,
    householdName: invite.tenantKey.name?.trim() || null,
    inviterName: invite.inviterAppuserKey.firstName?.trim() || null,
    role: invite.role,
  };
}

/**
 * Send an invite again, with a new link and another seven days. One that still holds its seat keeps
 * it, even in a full household. One that expired gave its seat up, so it takes one again as a new
 * invite does: under the household's lock, and refused when there is none left. It becomes the
 * invite of whoever resent it: the join page names them, and it ends with their place in the household.
 */
export async function resendHouseholdInvite(em: EntityManager, inviter: Appuser, tenant: Tenant, householdInviteKey: number): Promise<HouseholdInvite> {
  const invite = await em.transactional(async (tx) => {
    const locked = await lockTenant(tx, tenant.tenantKey);
    const resent = await loadInviteForTenant(tx, locked, householdInviteKey, await roleUnderLock(tx, locked, inviter), RESENDABLE);
    const pending = await pendingInvitesOf(tx, locked);
    if (!pending.some((other) => other.householdInviteKey === resent.householdInviteKey)) {
      const invitee = await tx.getRepository(Appuser).getUserByEmail(resent.emailAddress);
      await assertSeatFor(tx, locked, resent.emailAddress, invitee, pending);
    }
    resent.inviterAppuserKey = inviter;
    resent.status = HouseholdInviteStatus.PENDING;
    resent.token = generateToken();
    resent.expiresAt = new Date(Date.now() + INVITE_TTL_MS);
    await tx.flush();
    return resent;
  });
  sendInviteEmail(invite.emailAddress, inviter, invite.token);
  return invite;
}

export async function revokeHouseholdInvite(em: EntityManager, tenant: Tenant, actorRole: HouseholdRole | undefined, householdInviteKey: number): Promise<void> {
  await em.transactional(async (tx) => {
    const locked = await lockTenant(tx, tenant.tenantKey);
    const invite = await loadInviteForTenant(tx, locked, householdInviteKey, actorRole, [HouseholdInviteStatus.PENDING]);
    invite.status = HouseholdInviteStatus.REVOKED;
    await tx.flush();
  });
}

/**
 * Whether `email` may take a seat: they are not in the household, hold no other invite to it, and
 * members and pending invites leave a seat free. Call under `lockTenant`, with the invites that hold
 * a seat now and the account of that address, if there is one.
 */
async function assertSeatFor(tx: EntityManager, tenant: Tenant, email: string, account: Appuser | null, pending: HouseholdInvite[]): Promise<void> {
  if (account && await findActiveMembership(tx, tenant, account.appuserKey)) {
    throw new ConflictError('This person is already in your household.', ERROR_CODE.ALREADY_HOUSEHOLD_MEMBER);
  }
  if (pending.some((other) => other.emailAddress === email)) {
    throw new ConflictError('This person already has a pending invite. Resend it instead.');
  }
  if (await seatsTaken(tx, tenant, pending) >= householdMaxMembers()) {
    throw new ConflictError('Your household is full: members and pending invites take every seat.', ERROR_CODE.HOUSEHOLD_FULL);
  }
}

function inviterLabel(inviter: Appuser): string {
  return inviter.firstName?.trim() || inviter.emailAddress;
}

/**
 * The invite, locked until the transaction ends and read as it is now: it may have been accepted,
 * revoked or marked expired while the request waited. Call under `lockTenant`: the household is
 * always locked before its invites.
 */
async function loadInviteForTenant(em: EntityManager, tenant: Tenant, householdInviteKey: number, actorRole: HouseholdRole | undefined, statuses: HouseholdInviteStatus[]): Promise<HouseholdInvite> {
  const invite = await em.getRepository(HouseholdInvite).findOne({ deletedAt: null, householdInviteKey, tenantKey: tenant }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true });
  if (!invite) throw new NotFoundError('Invite not found');
  if (!householdCan(actorRole, { kind: 'manageInvite', role: invite.role })) {
    throw new ForbiddenError('You can only manage invites for roles below yours.', ERROR_CODE.HOUSEHOLD_ROLE_REQUIRED);
  }
  if (!statuses.includes(invite.status)) throw new ConflictError('This invite is no longer pending');
  return invite;
}

/**
 * Mark a lapsed invite expired, unless it was resent, or revoked, since it was read. The update
 * waits for a resend under way and checks the condition again, and a resend locks the invite before
 * reading it, so opening an old link never ends the invite that replaced it.
 */
async function markExpired(em: EntityManager, invite: HouseholdInvite): Promise<void> {
  await em.nativeUpdate(
    HouseholdInvite,
    { expiresAt: { $lte: new Date() }, householdInviteKey: invite.householdInviteKey, status: HouseholdInviteStatus.PENDING },
    { status: HouseholdInviteStatus.EXPIRED },
  );
}

/** Pending invites that still hold a seat: a lapsed one stops counting before it is marked expired. */
function pendingInvitesOf(em: EntityManager, tenant: Tenant): Promise<HouseholdInvite[]> {
  return em.find(HouseholdInvite, {
    deletedAt: null,
    expiresAt: { $gt: new Date() },
    status: HouseholdInviteStatus.PENDING,
    tenantKey: tenant,
  });
}

/**
 * The inviter's role now. The one the request was resolved with may be gone: they were removed,
 * left, or the household was dissolved while the request waited for the lock.
 */
async function roleUnderLock(tx: EntityManager, tenant: Tenant, inviter: Appuser): Promise<HouseholdRole | undefined> {
  const membership = await tx.findOne(
    AppuserTenant,
    { appuserKey: { appuserKey: inviter.appuserKey }, deletedAt: null, recordActive: true, tenantKey: tenant },
    { refresh: true },
  );
  return membership?.role;
}

/** Seats taken: active members plus pending invites. Call under `lockTenant`. */
async function seatsTaken(em: EntityManager, tenant: Tenant, pending: HouseholdInvite[]): Promise<number> {
  const activeMembers = await em.getRepository(AppuserTenant).countActiveByTenant(tenant);
  return activeMembers + pending.length;
}

/**
 * The email is in the inviter's language (`Appuser.language`): the invitee may have no account
 * yet. Its link opens the join page in the inviter's locale, where an existing account signs in
 * and confirms.
 */
function sendInviteEmail(email: string, inviter: Appuser, token: string): void {
  const send = async () => {
    const rendered = await renderHouseholdInviteEmail({
      acceptUrl: `${FRONTEND_URL.replace(/\/$/u, '')}/${accountLocale(inviter.language)}/join?token=${token}`,
      brandName: instanceName(),
      expiresInDays: INVITE_TTL_DAYS,
      inviterName: inviterLabel(inviter),
      language: copyLocale(inviter.language),
    });
    return sendRenderedEmail({ headers: {}, html: rendered.html, subject: rendered.subject, text: rendered.text, to: { email } });
  };
  fireAndForget(send(), { email, scope: 'household-invite' });
}

/**
 * Notify the inviter in their account language once their invite is accepted, so they know who
 * joined and can choose which private accounts to share. Skipped for the demo account, inactive
 * inviter accounts, or when no email provider is configured; never fails the acceptance itself.
 */
async function loadInviter(tx: EntityManager, invite: HouseholdInvite): Promise<Appuser | null> {
  const inviterKey = (invite.inviterAppuserKey as unknown as undefined | { appuserKey?: number })?.appuserKey;
  if (!inviterKey) return null;
  return tx.findOne(Appuser, { appuserKey: inviterKey }, { filters: false, refresh: true });
}

function sendInviteAcceptedEmail(householdInviteKey: number, inviter: Appuser, member: Appuser): void {
  if (inviter.accountType === AppuserAccountType.DEMO || member.accountType === AppuserAccountType.DEMO) return;
  if (!inviter.recordActive || inviter.deletedAt || !inviter.emailAddress) return;
  if (!isEmailConfigured()) {
    logger.info({ appuserKey: inviter.appuserKey, householdInviteKey }, 'Household invite accepted email not sent: no email provider is configured');
    return;
  }
  const inviterFirstName = inviter.firstName?.trim();
  const inviterEmail = inviter.emailAddress;
  const inviterLanguage = inviter.language;
  const inviterKey = inviter.appuserKey;
  const memberName = inviterLabel(member);
  const send = async () => {
    const link = accountLocale(inviterLanguage);
    const base = FRONTEND_URL.replace(/\/$/u, '');
    const rendered = await renderHouseholdInviteAcceptedEmail({
      accountsUrl: `${base}/${link}/accounts`,
      brandName: instanceName(),
      ...(inviterFirstName ? { firstName: inviterFirstName } : {}),
      language: copyLocale(inviterLanguage),
      memberName,
      settingsUrl: `${base}/${link}/settings`,
    });
    const outcome = await sendRenderedEmail({
      headers: {},
      html: rendered.html,
      idempotencyKey: `household-invite-accepted/${householdInviteKey}`,
      subject: rendered.subject,
      text: rendered.text,
      to: { email: inviterEmail, ...(inviterFirstName ? { name: inviterFirstName } : {}) },
    });
    if (outcome.type === 'rejected') {
      logger.warn({ appuserKey: inviterKey, errorCode: outcome.errorCode, householdInviteKey }, 'Household invite accepted email refused by the email provider');
    } else if (outcome.type === 'unknown') {
      logger.warn({ appuserKey: inviterKey, householdInviteKey }, 'Household invite accepted email: the email provider did not say whether it was sent');
    }
    return outcome;
  };
  fireAndForget(send(), { appuserKey: inviterKey, householdInviteKey, scope: 'household-invite-accepted' });
}

/**
 * Validate an invite token for the person it was sent to: a new signup, or a signed-in user
 * accepting it. Throws if the token is unknown, not pending, expired, or the email doesn't match
 * the invited email. Expired tokens are lazily marked EXPIRED.
 */
export async function validateInviteForEmail(em: EntityManager, token: string, email: string): Promise<HouseholdInvite> {
  // Each refusal carries its own code so the client can say what went wrong; the status
  // stays 400, which is all a client from before the codes looked at.
  const invite = await em.getRepository(HouseholdInvite).getByToken(token);
  if (invite?.status === HouseholdInviteStatus.ACCEPTED) {
    throw new BadRequestError('This invitation has already been used.', ERROR_CODE.INVITE_ALREADY_USED);
  }
  if (invite?.status === HouseholdInviteStatus.EXPIRED) {
    throw new BadRequestError('This invitation has expired.', ERROR_CODE.INVITE_EXPIRED);
  }
  if (invite?.status !== HouseholdInviteStatus.PENDING) {
    throw new BadRequestError('This invitation is invalid or has been revoked.', ERROR_CODE.INVITE_INVALID);
  }
  if (invite.expiresAt.getTime() <= Date.now()) {
    await markExpired(em, invite);
    throw new BadRequestError('This invitation has expired.', ERROR_CODE.INVITE_EXPIRED);
  }
  if (normalizeEmail(invite.emailAddress) !== normalizeEmail(email)) {
    throw new BadRequestError('This invitation was sent to a different email address.', ERROR_CODE.INVITE_EMAIL_MISMATCH);
  }
  return invite;
}

/**
 * Claim a validated invite inside `tx` and check the seat it is for. The claim is a conditional
 * UPDATE whose rowcount is the authority, so two submissions of the same token (a double-click, a
 * retry) cannot both join. The seat check counts active members under the household's lock, so
 * accepts of *different* invites at once cannot push the household past `HOUSEHOLD_MAX_MEMBERS`
 * either: they queue on the lock and the late one sees the earlier one's member. Pending invites
 * are not counted here: each was given a seat when it was sent. A household whose owner deleted
 * their account is dissolved and admits nobody, whatever invite is still about.
 */
async function claimInviteSeat(tx: EntityManager, invite: HouseholdInvite): Promise<Tenant> {
  const tenant = await lockTenant(tx, invite.tenantKey.tenantKey);
  const owner = await tx.findOne(Appuser, { appuserKey: ownerKeyOf(tenant) }, { filters: false, refresh: true });
  if (!owner || owner.deletedAt || !owner.recordActive) {
    throw new BadRequestError('This invitation is invalid or has been revoked.', ERROR_CODE.INVITE_INVALID);
  }
  const claimed = await tx.nativeUpdate(
    HouseholdInvite,
    { expiresAt: { $gt: new Date() }, householdInviteKey: invite.householdInviteKey, status: HouseholdInviteStatus.PENDING },
    { acceptedAt: new Date(), status: HouseholdInviteStatus.ACCEPTED },
  );
  if (claimed !== 1) {
    throw new ConflictError('This invite has already been used.', ERROR_CODE.INVITE_ALREADY_USED);
  }
  if (await tx.getRepository(AppuserTenant).countActiveByTenant(tenant) >= householdMaxMembers()) {
    throw new ConflictError('This household is already full.', ERROR_CODE.HOUSEHOLD_FULL);
  }
  return tenant;
}

/**
 * A new signup joins through its invite: claim it, then create the membership with the invite's
 * role. The claim and the insert share one transaction, so a failure to create the membership
 * releases the invite rather than burning it.
 */
export async function consumeInvite(em: EntityManager, invite: HouseholdInvite, newMember: Appuser): Promise<Tenant> {
  const { inviter, tenant } = await em.transactional(async (tx) => {
    const claimedTenant = await claimInviteSeat(tx, invite);
    await tx.getRepository(AppuserTenant).createAppuserTenant(newMember, claimedTenant, invite.role);
    await tx.flush();
    const loadedInviter = await loadInviter(tx, invite);
    return { inviter: loadedInviter, tenant: claimedTenant };
  });
  if (inviter) sendInviteAcceptedEmail(invite.householdInviteKey, inviter, newMember);
  return tenant;
}

/**
 * Whether a household holds accounts (bank, cash, card, investment, loan or asset) or
 * transactions. An existing user joins another household only from one that holds none: nothing
 * is merged, and nothing they own would be left where they can no longer see it.
 */
export async function householdHoldsMoneyData(em: EntityManager, tenantKey: number): Promise<boolean> {
  const [row] = await em.getConnection().execute<{ busy: boolean }[]>(
    `select (exists(select 1 from "account" where "tenant_key" = ? and "deleted_at" is null)
      or exists(select 1 from "transaction" where "tenant_key" = ? and "deleted_at" is null)
      or exists(select 1 from "portfolio" where "tenant_key" = ? and "deleted_at" is null)
      or exists(select 1 from "loan" where "tenant_key" = ? and "deleted_at" is null)
      or exists(select 1 from "manual_asset" where "tenant_key" = ? and "deleted_at" is null)) as "busy"`,
    [tenantKey, tenantKey, tenantKey, tenantKey, tenantKey],
    'all',
    em.getTransactionContext(),
  );
  return row?.busy === true;
}

/**
 * A signed-in, existing user accepts an invite: the explicit confirmation of the /join screen.
 * Nothing moves without this call — signing in with an invite token joins nothing.
 *
 * First version: allowed only from a household that holds no accounts or transactions (no data
 * is merged), and not by the owner of a household that has other members. Their old membership
 * ends, their bank connections there are revoked and, if they owned it, its pending invites are
 * revoked; whatever else they set up there (budgets, categories, rules) stays behind with the
 * empty household. They join with the invite's role, under the same seat rule as a signup. The
 * household's transfers are matched again once it has committed (recorded in the same transaction):
 * someone rejoining counts again among who sees the private accounts they own or have a share in there.
 */
export async function acceptInviteAsExistingUser(em: EntityManager, user: Appuser, currentTenant: Tenant, token: string): Promise<Tenant> {
  const invite = await validateInviteForEmail(em, token, user.emailAddress);
  const targetKey = invite.tenantKey.tenantKey;
  if (targetKey === currentTenant.tenantKey) {
    throw new ConflictError('You are already in this household.', ERROR_CODE.ALREADY_HOUSEHOLD_MEMBER);
  }

  const { inviter, target: joined } = await em.transactional(async (tx) => {
    // Both households are locked, in key order so two people swapping households cannot deadlock. The
    // one they leave must hold no data, so an account still being saved there is waited for.
    for (const tenantKey of [currentTenant.tenantKey, targetKey].sort((a, b) => a - b)) {
      await lockTenant(tx, tenantKey, { againstInserts: tenantKey === currentTenant.tenantKey });
    }
    const source = await lockTenant(tx, currentTenant.tenantKey);

    const current = await findActiveMembership(tx, source, user.appuserKey);
    if (!current) throw new ConflictError('Your household membership changed. Reload and try again.');
    const others = await tx.count(AppuserTenant, { appuserKey: { appuserKey: { $ne: user.appuserKey } }, deletedAt: null, recordActive: true, tenantKey: source });
    if (ownerKeyOf(source) === user.appuserKey && others > 0) {
      throw new ConflictError('You own a household with other members. Transfer ownership or remove them first.', ERROR_CODE.HOUSEHOLD_HAS_MEMBERS);
    }
    if (await householdHoldsMoneyData(tx, source.tenantKey)) {
      throw new ConflictError('Your household has accounts or transactions. Joining another household needs an empty one; nothing is merged.', ERROR_CODE.HOUSEHOLD_HAS_DATA);
    }

    const target = await claimInviteSeat(tx, invite);
    const now = new Date();
    current.recordActive = false;
    current.deletedAt = now;
    await revokeBankConnectionsOf(tx, source, user.appuserKey, now);
    await revokePendingInvites(tx, ownerKeyOf(source) === user.appuserKey ? { tenant: source } : { sentBy: user.appuserKey, tenant: source });
    tx.create(AppuserTenant, { appuserKey: user, recordActive: true, role: invite.role, tenantKey: target }, { partial: true });
    await tx.flush();
    // Someone coming back finds the shares and accounts they left (`account-access.ts`): they count
    // again among who sees those, so the household's transfer pairs are matched again once this commits.
    await recordTransferMatchingAfterAudienceChange(tx, { tenantKey: target.tenantKey });
    const loadedInviter = await loadInviter(tx, invite);
    return { inviter: loadedInviter, target };
  });
  if (inviter) sendInviteAcceptedEmail(invite.householdInviteKey, inviter, user);
  return joined;
}
