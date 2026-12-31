import { randomUUID } from 'node:crypto';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocked = vi.hoisted(() => {
  const pending: Promise<unknown>[] = [];
  return {
    fireAndForget: vi.fn((promise: Promise<unknown>) => {
      pending.push(Promise.resolve(promise).catch(() => undefined));
    }),
    pending,
    sendRenderedEmail: vi.fn<typeof sendRenderedEmail>().mockResolvedValue({ providerMessageIds: ['provider-1'], type: 'accepted' }),
  };
});

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/email/email', () => ({ sendRenderedEmail: mocked.sendRenderedEmail }));
vi.mock('@utils/fire-and-forget', () => ({ fireAndForget: mocked.fireAndForget }));

import { addPartner, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Account } from '@entity/Account';
import { Appuser, AppuserAccountType, SupportedLanguages } from '@entity/Appuser';
import { AppuserTenant, HouseholdRole } from '@entity/AppuserTenant';
import { Tenant } from '@entity/Tenant';
import type { sendRenderedEmail } from '@service/email/email';
import { accountLocale } from '@utils/account-language';

import {
  acceptInviteAsExistingUser,
  consumeInvite,
  createHouseholdInvite,
  resendHouseholdInvite,
  validateInviteForEmail,
} from '../household-invite.service';
import { leaveOrRemoveMember } from '../household-membership.service';

/*
 * Two always-sent household emails:
 * - `household-invite-accepted` to the inviter (in the inviter's language) when an invite is
 *   accepted, either by a new signup or an existing account confirming;
 * - `household-member-removed` to a member removed by an owner or admin (in the removed member's
 *   language), never when leaving voluntarily.
 * Both skip demo accounts and unconfigured email providers, and never fail the household action.
 */
describe('household lifecycle emails', () => {
  const db = useTestDatabase();
  let household: Household;
  let owner: Appuser;
  let tenant: Tenant;

  beforeEach(async () => {
    vi.clearAllMocks();
    mocked.pending.length = 0;
    vi.stubEnv('EMAIL_DRIVER', 'resend');
    household = await seedHousehold(db.em());
    owner = household.appuser;
    tenant = household.tenant;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  async function flushEmails() {
    await Promise.all(mocked.pending.splice(0));
    return mocked.sendRenderedEmail.mock.calls.map(([payload]) => payload);
  }

  async function discardInviteEmails() {
    await flushEmails();
    mocked.sendRenderedEmail.mockClear();
  }

  function removeAsOwner(partner: Appuser) {
    return leaveOrRemoveMember(db.em(), tenant, owner, HouseholdRole.OWNER, partner.appuserKey, { endSessions: () => Promise.resolve() });
  }

  async function createAppuser(overrides: Partial<Appuser> = {}): Promise<Appuser> {
    const em = db.em();
    const user = em.create(Appuser, {
      currencyKey: household.currency,
      emailAddress: overrides.emailAddress ?? `member-${randomUUID()}@example.test`,
      externalUserId: `auth-${randomUUID()}`,
      firstName: overrides.firstName ?? 'Rui',
      language: overrides.language ?? SupportedLanguages.EN,
      recordActive: true,
      ...overrides,
    }, { partial: true });
    await em.flush();
    return user;
  }

  describe('household-invite-accepted', () => {
    it.each([
      [SupportedLanguages.EN, 'en'],
      [SupportedLanguages.PT, 'pt'],
      [SupportedLanguages.ES, 'es'],
      [SupportedLanguages.IT, 'it'],
      [SupportedLanguages.FR, 'fr'],
      [SupportedLanguages.DE, 'de'],
    ])('notifies the inviter in %s when a new signup accepts an invite', async (language, locale) => {
      const em = db.em();
      const inviter = await em.findOneOrFail(Appuser, { appuserKey: owner.appuserKey });
      inviter.firstName = 'Marta';
      inviter.language = language;
      await em.flush();

      const invite = await createHouseholdInvite(em, inviter, HouseholdRole.OWNER, await em.findOneOrFail(Tenant, { tenantKey: tenant.tenantKey }), 'newcomer@example.test');
      await discardInviteEmails();

      const newcomer = await createAppuser({ emailAddress: 'newcomer@example.test', firstName: 'Rui', language: SupportedLanguages.EN });
      const validated = await validateInviteForEmail(db.em(), invite.token, newcomer.emailAddress);
      await consumeInvite(db.em(), validated, newcomer);

      const sent = await flushEmails();
      expect(sent).toHaveLength(1);
      const [email] = sent;
      expect(email?.to.email).toBe(inviter.emailAddress);
      expect(email?.html).toMatch(new RegExp(`<html[^>]*lang="${locale}"`, 'u'));
      expect(email?.subject).toContain('Rui');
      expect(email?.html).toContain(`/${accountLocale(language)}/accounts`);
      expect(email?.html).toContain(`/${accountLocale(language)}/settings`);
      expect(email?.html).not.toMatch(/utm_|unsubscribe|email-opt-out/iu);
      expect(email?.idempotencyKey).toBe(`household-invite-accepted/${invite.householdInviteKey}`);
    });

    it('notifies the inviter in their language when an existing account confirms an invite', async () => {
      const em = db.em();
      const inviter = await em.findOneOrFail(Appuser, { appuserKey: owner.appuserKey });
      inviter.firstName = 'Marta';
      inviter.language = SupportedLanguages.PT;
      await em.flush();

      const outsider = await seedHousehold(db.em());
      const outsiderEm = db.em();
      (await outsiderEm.findOneOrFail(Account, { accountKey: outsider.account.accountKey }, { filters: false })).deletedAt = new Date();
      const outsiderUser = await outsiderEm.findOneOrFail(Appuser, { appuserKey: outsider.appuser.appuserKey });
      outsiderUser.emailAddress = 'existing@example.test';
      outsiderUser.firstName = 'Inês';
      await outsiderEm.flush();

      const invite = await createHouseholdInvite(em, inviter, HouseholdRole.OWNER, await em.findOneOrFail(Tenant, { tenantKey: tenant.tenantKey }), outsiderUser.emailAddress);
      await discardInviteEmails();

      await acceptInviteAsExistingUser(
        db.em(),
        await db.em().findOneOrFail(Appuser, { appuserKey: outsider.appuser.appuserKey }),
        await db.em().findOneOrFail(Tenant, { tenantKey: outsider.tenant.tenantKey }),
        invite.token,
      );

      const sent = await flushEmails();
      expect(sent).toHaveLength(1);
      const [email] = sent;
      expect(email?.to.email).toBe(inviter.emailAddress);
      expect(email?.html).toMatch(/<html[^>]*lang="pt"/u);
      expect(email?.subject).toContain('Inês');
      expect(email?.html).toContain('/pt/accounts');
      expect(email?.text).not.toContain('você');
    });

    it('sends nothing when existing-account acceptance is refused because their household holds data', async () => {
      const outsider = await seedHousehold(db.em());
      const invite = await createHouseholdInvite(db.em(), owner, HouseholdRole.OWNER, tenant, outsider.appuser.emailAddress);
      await discardInviteEmails();

      await expect(
        acceptInviteAsExistingUser(
          db.em(),
          await db.em().findOneOrFail(Appuser, { appuserKey: outsider.appuser.appuserKey }),
          await db.em().findOneOrFail(Tenant, { tenantKey: outsider.tenant.tenantKey }),
          invite.token,
        ),
      ).rejects.toThrow(/accounts or transactions/u);

      expect(await flushEmails()).toHaveLength(0);
    });

    it('notifies whoever last resent the invite, in their language', async () => {
      const admin = await addPartner(db.em(), household, { role: HouseholdRole.ADMIN });
      const em = db.em();
      const adminUser = await em.findOneOrFail(Appuser, { appuserKey: admin.appuserKey });
      adminUser.firstName = 'Sofia';
      adminUser.language = SupportedLanguages.FR;
      await em.flush();

      const invite = await createHouseholdInvite(em, owner, HouseholdRole.OWNER, tenant, 'friend@example.test');
      const resent = await resendHouseholdInvite(em, adminUser, await em.findOneOrFail(Tenant, { tenantKey: tenant.tenantKey }), invite.householdInviteKey);
      await discardInviteEmails();

      const newcomer = await createAppuser({ emailAddress: 'friend@example.test', firstName: 'Lucas' });
      const validated = await validateInviteForEmail(db.em(), resent.token, newcomer.emailAddress);
      await consumeInvite(db.em(), validated, newcomer);

      const sent = await flushEmails();
      expect(sent).toHaveLength(1);
      expect(sent[0]?.to.email).toBe(adminUser.emailAddress);
      expect(sent[0]?.html).toMatch(/<html[^>]*lang="fr"/u);
      expect(sent[0]?.subject).toContain('Lucas');
    });

    it('uses the sender of the accepted invitation even when a resend overlaps signup', async () => {
      const admin = await addPartner(db.em(), household, { role: HouseholdRole.ADMIN });
      const invite = await createHouseholdInvite(db.em(), owner, HouseholdRole.OWNER, tenant, 'friend@example.test');
      const validated = await validateInviteForEmail(db.em(), invite.token, invite.emailAddress);
      await resendHouseholdInvite(db.em(), admin, tenant, invite.householdInviteKey);
      await discardInviteEmails();

      const newcomer = await createAppuser({ emailAddress: invite.emailAddress });
      await consumeInvite(db.em(), validated, newcomer);

      const sent = await flushEmails();
      expect(sent.map((email) => email.to.email)).toEqual([admin.emailAddress]);
    });

    it('escapes HTML in the joiner name and falls back to their email when they have no first name', async () => {
      const em = db.em();
      const invite = await createHouseholdInvite(em, owner, HouseholdRole.OWNER, tenant, 'xss@example.test');
      await discardInviteEmails();

      const newcomer = await createAppuser({ emailAddress: 'xss@example.test', firstName: '<script>alert(1)</script>\r\nRui' });
      const validated = await validateInviteForEmail(db.em(), invite.token, newcomer.emailAddress);
      await consumeInvite(db.em(), validated, newcomer);

      const sent = await flushEmails();
      expect(sent).toHaveLength(1);
      expect(sent[0]?.subject).not.toMatch(/[\r\n]/u);
      expect(sent[0]?.html).not.toContain('<script>');
      expect(sent[0]?.html).toContain('&lt;script&gt;');

      const invite2 = await createHouseholdInvite(em, owner, HouseholdRole.OWNER, tenant, 'noname@example.test');
      await discardInviteEmails();

      const nameless = await createAppuser({ emailAddress: 'noname@example.test', firstName: '' });
      const validated2 = await validateInviteForEmail(db.em(), invite2.token, nameless.emailAddress);
      await consumeInvite(db.em(), validated2, nameless);

      const sent2 = await flushEmails();
      expect(sent2).toHaveLength(1);
      expect(sent2[0]?.subject).toContain('noname@example.test');
    });

    it('skips sending when no email provider is configured', async () => {
      const em = db.em();
      const invite = await createHouseholdInvite(em, owner, HouseholdRole.OWNER, tenant, 'quiet@example.test');
      await discardInviteEmails();
      vi.stubEnv('EMAIL_DRIVER', 'log');

      const newcomer = await createAppuser({ emailAddress: 'quiet@example.test', firstName: 'Rui' });
      const validated = await validateInviteForEmail(db.em(), invite.token, newcomer.emailAddress);
      await consumeInvite(db.em(), validated, newcomer);

      expect(await flushEmails()).toHaveLength(0);
    });

    it('skips sending when the inviter is a demo account', async () => {
      const em = db.em();
      const inviter = await em.findOneOrFail(Appuser, { appuserKey: owner.appuserKey });
      const invite = await createHouseholdInvite(em, inviter, HouseholdRole.OWNER, await em.findOneOrFail(Tenant, { tenantKey: tenant.tenantKey }), 'demo-inviter@example.test');
      await discardInviteEmails();

      inviter.accountType = AppuserAccountType.DEMO;
      await em.flush();

      const newcomer = await createAppuser({ emailAddress: 'demo-inviter@example.test', firstName: 'Rui' });
      const validated = await validateInviteForEmail(db.em(), invite.token, newcomer.emailAddress);
      await consumeInvite(db.em(), validated, newcomer);

      expect(await flushEmails()).toHaveLength(0);
    });

    it('completes invite acceptance cleanly even when email delivery throws', async () => {
      const em = db.em();
      const invite = await createHouseholdInvite(em, owner, HouseholdRole.OWNER, tenant, 'failing-mail@example.test');
      await discardInviteEmails();

      mocked.sendRenderedEmail.mockRejectedValueOnce(new Error('provider down'));

      const newcomer = await createAppuser({ emailAddress: 'failing-mail@example.test', firstName: 'Rui' });
      const validated = await validateInviteForEmail(db.em(), invite.token, newcomer.emailAddress);
      const joined = await consumeInvite(db.em(), validated, newcomer);

      expect(joined.tenantKey).toBe(tenant.tenantKey);
      const membership = await db.em().findOne(AppuserTenant, { appuserKey: { appuserKey: newcomer.appuserKey }, recordActive: true, tenantKey: { tenantKey: tenant.tenantKey } });
      expect(membership).not.toBeNull();
      expect(await flushEmails()).toHaveLength(1);
    });
  });

  describe('household-member-removed', () => {
    it.each([
      [SupportedLanguages.EN, 'en'],
      [SupportedLanguages.PT, 'pt'],
      [SupportedLanguages.ES, 'es'],
      [SupportedLanguages.IT, 'it'],
      [SupportedLanguages.FR, 'fr'],
      [SupportedLanguages.DE, 'de'],
    ])('notifies a removed member in %s with no CTA or links', async (language, locale) => {
      const partner = await addPartner(db.em(), household, { role: HouseholdRole.MEMBER });
      const em = db.em();
      const partnerRow = await em.findOneOrFail(Appuser, { appuserKey: partner.appuserKey });
      partnerRow.firstName = 'Rui';
      partnerRow.language = language;
      await em.flush();

      await removeAsOwner(partner);

      const sent = await flushEmails();
      expect(sent).toHaveLength(1);
      const [email] = sent;
      expect(email?.to.email).toBe(partner.emailAddress);
      expect(email?.html).toMatch(new RegExp(`<html[^>]*lang="${locale}"`, 'u'));
      expect(email?.html).not.toMatch(/href=/iu);
      expect(email?.html).not.toMatch(/utm_|unsubscribe|email-opt-out/iu);
      expect(email?.idempotencyKey).toMatch(new RegExp(`^household-member-removed/${tenant.tenantKey}/${partner.appuserKey}/`, 'u'));
    });

    it('sends when an admin removes a member', async () => {
      const admin = await addPartner(db.em(), household, { role: HouseholdRole.ADMIN });
      const viewer = await addPartner(db.em(), household, { role: HouseholdRole.VIEWER });

      await leaveOrRemoveMember(
        db.em(),
        tenant,
        admin,
        HouseholdRole.ADMIN,
        viewer.appuserKey,
        { endSessions: () => Promise.resolve() },
      );

      const sent = await flushEmails();
      expect(sent).toHaveLength(1);
      expect(sent[0]?.to.email).toBe(viewer.emailAddress);
      expect(sent[0]?.text).toMatch(/signed out/iu);
    });

    it('still explains removal without claiming sign-out if session revocation failed', async () => {
      const partner = await addPartner(db.em(), household);
      const endSessions = vi.fn().mockRejectedValue(new Error('sessions unavailable'));

      await leaveOrRemoveMember(db.em(), tenant, owner, HouseholdRole.OWNER, partner.appuserKey, { endSessions });

      const sent = await flushEmails();
      expect(endSessions).toHaveBeenCalledOnce();
      expect(sent.map((email) => email.to.email)).toEqual([partner.emailAddress]);
      expect(sent[0]?.html).not.toMatch(/signed out/iu);
      expect(sent[0]?.text).not.toMatch(/signed out/iu);
    });

    it('never sends when a member leaves voluntarily', async () => {
      const partner = await addPartner(db.em(), household, { role: HouseholdRole.MEMBER });

      await leaveOrRemoveMember(
        db.em(),
        tenant,
        partner,
        HouseholdRole.MEMBER,
        partner.appuserKey,
      );

      expect(await flushEmails()).toHaveLength(0);
    });

    it('skips sending when no email provider is configured', async () => {
      vi.stubEnv('EMAIL_DRIVER', 'log');
      const partner = await addPartner(db.em(), household, { role: HouseholdRole.MEMBER });

      await removeAsOwner(partner);

      expect(await flushEmails()).toHaveLength(0);
    });

    it('skips sending for a demo account', async () => {
      const partner = await addPartner(db.em(), household, { role: HouseholdRole.MEMBER });
      const em = db.em();
      const partnerRow = await em.findOneOrFail(Appuser, { appuserKey: partner.appuserKey });
      partnerRow.accountType = AppuserAccountType.DEMO;
      await em.flush();

      await removeAsOwner(partner);

      expect(await flushEmails()).toHaveLength(0);
    });

    it('completes removal cleanly even when email delivery throws', async () => {
      const partner = await addPartner(db.em(), household, { role: HouseholdRole.MEMBER });
      mocked.sendRenderedEmail.mockRejectedValueOnce(new Error('provider down'));

      await expect(removeAsOwner(partner)).resolves.toBeUndefined();

      const membership = await db.em().findOne(AppuserTenant, { appuserKey: { appuserKey: partner.appuserKey }, recordActive: true, tenantKey: { tenantKey: tenant.tenantKey } });
      expect(membership).toBeNull();
      expect(await flushEmails()).toHaveLength(1);
    });

    it('sends nothing when removal is refused', async () => {
      const memberA = await addPartner(db.em(), household, { role: HouseholdRole.MEMBER });
      const memberB = await addPartner(db.em(), household, { role: HouseholdRole.MEMBER });

      await expect(
        leaveOrRemoveMember(
          db.em(),
          tenant,
          memberA,
          HouseholdRole.MEMBER,
          memberB.appuserKey,
        ),
      ).rejects.toThrow(/role is below yours/u);

      expect(await flushEmails()).toHaveLength(0);
    });
  });
});
