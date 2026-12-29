import { randomUUID } from 'node:crypto';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocked = vi.hoisted(() => {
  const pending: Promise<unknown>[] = [];
  return {
    fireAndForget: vi.fn((promise: Promise<unknown>) => {
      pending.push(Promise.resolve(promise).catch(() => undefined));
    }),
    pending,
    sendRenderedEmail: vi.fn(() => Promise.resolve({ providerMessageIds: ['provider-1'], type: 'accepted' as const })),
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

import {
  acceptInviteAsExistingUser,
  consumeInvite,
  createHouseholdInvite,
  resendHouseholdInvite,
  validateInviteForEmail,
} from '../household-invite.service';
import { leaveOrRemoveMember } from '../household-membership.service';

interface SentEmailPayload {
  html: string;
  idempotencyKey?: string;
  subject: string;
  text: string;
  to: { email: string; name?: string };
}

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

  async function flushEmails(): Promise<SentEmailPayload[]> {
    await Promise.all(mocked.pending.splice(0));
    return (mocked.sendRenderedEmail.mock.calls as unknown as [SentEmailPayload][]).map(([payload]) => payload);
  }

  function clearRecordedEmails() {
    mocked.pending.length = 0;
    mocked.fireAndForget.mockClear();
    mocked.sendRenderedEmail.mockClear();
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
    ])('notifies the inviter in %s when a new signup accepts an invite', async (language, locale) => {
      const em = db.em();
      const inviter = await em.findOneOrFail(Appuser, { appuserKey: owner.appuserKey });
      inviter.firstName = 'Marta';
      inviter.language = language;
      await em.flush();

      const invite = await createHouseholdInvite(em, inviter, HouseholdRole.OWNER, await em.findOneOrFail(Tenant, { tenantKey: tenant.tenantKey }), 'newcomer@example.test');
      await flushEmails();
      clearRecordedEmails();

      const newcomer = await createAppuser({ emailAddress: 'newcomer@example.test', firstName: 'Rui', language: SupportedLanguages.EN });
      const validated = await validateInviteForEmail(db.em(), invite.token, newcomer.emailAddress);
      await consumeInvite(db.em(), validated, newcomer);

      const sent = await flushEmails();
      expect(sent).toHaveLength(1);
      const [email] = sent;
      expect(email?.to.email).toBe(inviter.emailAddress);
      expect(email?.html).toMatch(new RegExp(`<html[^>]*lang="${locale}"`, 'u'));
      expect(email?.subject).toContain('Rui');
      expect(email?.html).toContain(`/${locale}/accounts`);
      expect(email?.html).toContain(`/${locale}/settings`);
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
      await flushEmails();
      clearRecordedEmails();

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
      const invite = await createHouseholdInvite(db.em(), await db.em().findOneOrFail(Appuser, { appuserKey: owner.appuserKey }), HouseholdRole.OWNER, await db.em().findOneOrFail(Tenant, { tenantKey: tenant.tenantKey }), outsider.appuser.emailAddress);
      await flushEmails();
      clearRecordedEmails();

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

      const invite = await createHouseholdInvite(em, await em.findOneOrFail(Appuser, { appuserKey: owner.appuserKey }), HouseholdRole.OWNER, await em.findOneOrFail(Tenant, { tenantKey: tenant.tenantKey }), 'friend@example.test');
      const resent = await resendHouseholdInvite(em, adminUser, await em.findOneOrFail(Tenant, { tenantKey: tenant.tenantKey }), invite.householdInviteKey);
      await flushEmails();
      clearRecordedEmails();

      const newcomer = await createAppuser({ emailAddress: 'friend@example.test', firstName: 'Lucas' });
      const validated = await validateInviteForEmail(db.em(), resent.token, newcomer.emailAddress);
      await consumeInvite(db.em(), validated, newcomer);

      const sent = await flushEmails();
      expect(sent).toHaveLength(1);
      expect(sent[0]?.to.email).toBe(adminUser.emailAddress);
      expect(sent[0]?.html).toMatch(/<html[^>]*lang="fr"/u);
      expect(sent[0]?.subject).toContain('Lucas');
    });

    it('escapes HTML in the joiner name and falls back to their email when they have no first name', async () => {
      const em = db.em();
      const invite = await createHouseholdInvite(em, await em.findOneOrFail(Appuser, { appuserKey: owner.appuserKey }), HouseholdRole.OWNER, await em.findOneOrFail(Tenant, { tenantKey: tenant.tenantKey }), 'xss@example.test');
      await flushEmails();
      clearRecordedEmails();

      const newcomer = await createAppuser({ emailAddress: 'xss@example.test', firstName: '<script>alert(1)</script>' });
      const validated = await validateInviteForEmail(db.em(), invite.token, newcomer.emailAddress);
      await consumeInvite(db.em(), validated, newcomer);

      const sent = await flushEmails();
      expect(sent).toHaveLength(1);
      expect(sent[0]?.html).not.toContain('<script>');
      expect(sent[0]?.html).toContain('&lt;script&gt;');

      clearRecordedEmails();
      const invite2 = await createHouseholdInvite(em, await em.findOneOrFail(Appuser, { appuserKey: owner.appuserKey }), HouseholdRole.OWNER, await em.findOneOrFail(Tenant, { tenantKey: tenant.tenantKey }), 'noname@example.test');
      await flushEmails();
      clearRecordedEmails();

      const nameless = await createAppuser({ emailAddress: 'noname@example.test', firstName: '' });
      const validated2 = await validateInviteForEmail(db.em(), invite2.token, nameless.emailAddress);
      await consumeInvite(db.em(), validated2, nameless);

      const sent2 = await flushEmails();
      expect(sent2).toHaveLength(1);
      expect(sent2[0]?.subject).toContain('noname@example.test');
    });

    it('skips sending when no email provider is configured', async () => {
      const em = db.em();
      const invite = await createHouseholdInvite(em, await em.findOneOrFail(Appuser, { appuserKey: owner.appuserKey }), HouseholdRole.OWNER, await em.findOneOrFail(Tenant, { tenantKey: tenant.tenantKey }), 'quiet@example.test');
      await flushEmails();
      clearRecordedEmails();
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
      await flushEmails();
      clearRecordedEmails();

      inviter.accountType = AppuserAccountType.DEMO;
      await em.flush();

      const newcomer = await createAppuser({ emailAddress: 'demo-inviter@example.test', firstName: 'Rui' });
      const validated = await validateInviteForEmail(db.em(), invite.token, newcomer.emailAddress);
      await consumeInvite(db.em(), validated, newcomer);

      expect(await flushEmails()).toHaveLength(0);
    });

    it('completes invite acceptance cleanly even when email delivery throws', async () => {
      const em = db.em();
      const invite = await createHouseholdInvite(em, await em.findOneOrFail(Appuser, { appuserKey: owner.appuserKey }), HouseholdRole.OWNER, await em.findOneOrFail(Tenant, { tenantKey: tenant.tenantKey }), 'failing-mail@example.test');
      await flushEmails();
      clearRecordedEmails();

      mocked.sendRenderedEmail.mockRejectedValueOnce(new Error('provider down'));

      const newcomer = await createAppuser({ emailAddress: 'failing-mail@example.test', firstName: 'Rui' });
      const validated = await validateInviteForEmail(db.em(), invite.token, newcomer.emailAddress);
      const joined = await consumeInvite(db.em(), validated, newcomer);

      expect(joined.tenantKey).toBe(tenant.tenantKey);
      const membership = await db.em().findOne(AppuserTenant, { appuserKey: { appuserKey: newcomer.appuserKey }, recordActive: true, tenantKey: { tenantKey: tenant.tenantKey } });
      expect(membership).not.toBeNull();
      await flushEmails();
    });
  });

  describe('household-member-removed', () => {
    it.each([
      [SupportedLanguages.EN, 'en'],
      [SupportedLanguages.PT, 'pt'],
      [SupportedLanguages.ES, 'es'],
      [SupportedLanguages.IT, 'it'],
      [SupportedLanguages.FR, 'fr'],
    ])('notifies a removed member in %s with no CTA or links', async (language, locale) => {
      const partner = await addPartner(db.em(), household, { role: HouseholdRole.MEMBER });
      const em = db.em();
      const partnerRow = await em.findOneOrFail(Appuser, { appuserKey: partner.appuserKey });
      partnerRow.firstName = 'Rui';
      partnerRow.language = language;
      await em.flush();

      await leaveOrRemoveMember(
        db.em(),
        await db.em().findOneOrFail(Tenant, { tenantKey: tenant.tenantKey }),
        await db.em().findOneOrFail(Appuser, { appuserKey: owner.appuserKey }),
        HouseholdRole.OWNER,
        partner.appuserKey,
        { endSessions: () => Promise.resolve() },
      );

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
        await db.em().findOneOrFail(Tenant, { tenantKey: tenant.tenantKey }),
        await db.em().findOneOrFail(Appuser, { appuserKey: admin.appuserKey }),
        HouseholdRole.ADMIN,
        viewer.appuserKey,
        { endSessions: () => Promise.resolve() },
      );

      const sent = await flushEmails();
      expect(sent).toHaveLength(1);
      expect(sent[0]?.to.email).toBe(viewer.emailAddress);
    });

    it('never sends when a member leaves voluntarily', async () => {
      const partner = await addPartner(db.em(), household, { role: HouseholdRole.MEMBER });

      await leaveOrRemoveMember(
        db.em(),
        await db.em().findOneOrFail(Tenant, { tenantKey: tenant.tenantKey }),
        await db.em().findOneOrFail(Appuser, { appuserKey: partner.appuserKey }),
        HouseholdRole.MEMBER,
        partner.appuserKey,
      );

      expect(await flushEmails()).toHaveLength(0);
    });

    it('skips sending when no email provider is configured', async () => {
      vi.stubEnv('EMAIL_DRIVER', 'log');
      const partner = await addPartner(db.em(), household, { role: HouseholdRole.MEMBER });

      await leaveOrRemoveMember(
        db.em(),
        await db.em().findOneOrFail(Tenant, { tenantKey: tenant.tenantKey }),
        await db.em().findOneOrFail(Appuser, { appuserKey: owner.appuserKey }),
        HouseholdRole.OWNER,
        partner.appuserKey,
        { endSessions: () => Promise.resolve() },
      );

      expect(await flushEmails()).toHaveLength(0);
    });

    it('skips sending for a demo account', async () => {
      const partner = await addPartner(db.em(), household, { role: HouseholdRole.MEMBER });
      const em = db.em();
      const partnerRow = await em.findOneOrFail(Appuser, { appuserKey: partner.appuserKey });
      partnerRow.accountType = AppuserAccountType.DEMO;
      await em.flush();

      await leaveOrRemoveMember(
        db.em(),
        await db.em().findOneOrFail(Tenant, { tenantKey: tenant.tenantKey }),
        await db.em().findOneOrFail(Appuser, { appuserKey: owner.appuserKey }),
        HouseholdRole.OWNER,
        partner.appuserKey,
        { endSessions: () => Promise.resolve() },
      );

      expect(await flushEmails()).toHaveLength(0);
    });

    it('completes removal cleanly even when email delivery throws', async () => {
      const partner = await addPartner(db.em(), household, { role: HouseholdRole.MEMBER });
      mocked.sendRenderedEmail.mockRejectedValueOnce(new Error('provider down'));

      await expect(
        leaveOrRemoveMember(
          db.em(),
          await db.em().findOneOrFail(Tenant, { tenantKey: tenant.tenantKey }),
          await db.em().findOneOrFail(Appuser, { appuserKey: owner.appuserKey }),
          HouseholdRole.OWNER,
          partner.appuserKey,
          { endSessions: () => Promise.resolve() },
        ),
      ).resolves.toBeUndefined();

      const membership = await db.em().findOne(AppuserTenant, { appuserKey: { appuserKey: partner.appuserKey }, recordActive: true, tenantKey: { tenantKey: tenant.tenantKey } });
      expect(membership).toBeNull();
      await flushEmails();
    });

    it('sends nothing when removal is refused', async () => {
      const memberA = await addPartner(db.em(), household, { role: HouseholdRole.MEMBER });
      const memberB = await addPartner(db.em(), household, { role: HouseholdRole.MEMBER });

      await expect(
        leaveOrRemoveMember(
          db.em(),
          await db.em().findOneOrFail(Tenant, { tenantKey: tenant.tenantKey }),
          await db.em().findOneOrFail(Appuser, { appuserKey: memberA.appuserKey }),
          HouseholdRole.MEMBER,
          memberB.appuserKey,
        ),
      ).rejects.toThrow(/role is below yours/u);

      expect(await flushEmails()).toHaveLength(0);
    });
  });
});
