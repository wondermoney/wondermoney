import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import { addAccount, addPartner, currencyFor, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { demoAccounts, demoCompanion, demoPersona } from '@app/database/seeders/demo/demo-fixtures';
import { Account } from '@entity/Account';
import { AccountFinancialInstitution } from '@entity/AccountFinancialInstitution';
import { AccountType } from '@entity/AccountType';
import { Appuser, AppuserAccountType } from '@entity/Appuser';
import { AppuserTenant, HouseholdRole } from '@entity/AppuserTenant';
import { Tenant, TenantType } from '@entity/Tenant';
import { upsertDemoHouseholdCore } from '@service/demo-data/demo-household-core';
import { resetDemoHousehold } from '@service/demo-data/demo-household-reset.service';
import { reviewPersona } from '@service/review-account/review-account-seed.service';
import { getRef } from '@utils/em-helpers';

describe('resetting the demo household', () => {
  const db = useTestDatabase();

  /** Every row the reset may write, outside the demo household. */
  const others = async (demoTenantKey: number) => {
    const em = db.em();
    const rows = await em.getConnection().execute<Record<string, unknown>[]>(
      ['account', 'budget', 'loan', 'portfolio', 'appuser_tenant']
        .map((table) => `select '${table}' as source, to_jsonb(row) as data from "${table}" row where tenant_key is distinct from ${demoTenantKey}`)
        .join(' union all ') + ' order by 1, 2',
    );
    return JSON.stringify(rows);
  };

  it('puts back the demo with its two members, and refuses to touch any other household', async () => {
    // The core upsert needs only these lookups besides the EUR provided by seedHousehold.
    // The full reference catalogue, stock prices and transaction history belong to the seed test.
    const setup = db.em();
    const regular = await seedHousehold(setup);
    await currencyFor(setup, 'USD');
    setup.create(AccountType, { description: 'CREDIT_CARD' }, { partial: true });
    setup.create(AccountFinancialInstitution, { id: 'activo', name: 'Banco ActivoBank' }, { partial: true });
    setup.create(AccountFinancialInstitution, { id: 'revolut', name: 'Revolut' }, { partial: true });
    await setup.flush();

    // As the review seeder leaves it: a regular account in a household of its own, holding the same samples.
    const review = await seedHousehold(setup);
    review.tenant.name = reviewPersona.householdName;
    await upsertDemoHouseholdCore(setup, review.appuser, review.tenant);
    await setup.flush();
    await setup.nativeUpdate(Account, { accountId: demoAccounts.savings.accountId, tenantKey: review.tenant }, { balance: 5 });

    // No demo yet: the review household holds the demo's samples, and is not taken for it.
    const beforeDemo = await others(0);
    await expect(resetDemoHousehold(db.em())).rejects.toThrow('demo appuser');
    expect(await others(0)).toBe(beforeDemo);

    const demo = await seedHousehold(setup);
    const companion = await addPartner(setup, demo);
    setup.assign(demo.appuser, { accountType: AppuserAccountType.DEMO, emailAddress: demoPersona.email });
    setup.assign(demo.tenant, { name: demoPersona.householdName, tenantType: TenantType.DEMO });
    setup.assign(companion, {
      accountType: AppuserAccountType.DEMO,
      emailAddress: demoCompanion.email,
      externalUserId: demoCompanion.externalUserId,
    });
    await upsertDemoHouseholdCore(setup, demo.appuser, demo.tenant);
    await setup.flush();
    const { appuserKey } = demo.appuser;
    const { tenantKey } = demo.tenant;
    const members = () => db.em().count(AppuserTenant, { recordActive: true, tenantKey: { tenantKey } });
    expect(await members()).toBe(2);
    const savings = () => db.em().findOneOrFail(Account, { accountId: demoAccounts.savings.accountId, tenantKey: { tenantKey } });
    const spoil = () => db.em().nativeUpdate(Account, { accountId: demoAccounts.savings.accountId, tenantKey: { tenantKey } }, { accountName: 'Changed' });
    const untouched = await others(tenantKey);

    await spoil();
    expect(await resetDemoHousehold(db.em())).toMatchObject({ demoAppuser: appuserKey, demoTenant: tenantKey });
    expect((await savings()).accountName).toBe(demoAccounts.savings.accountName);
    expect(await members()).toBe(2);
    expect(await others(tenantKey)).toBe(untouched);

    /** The reset is refused while `change` stands, with nothing written anywhere; then it is undone. */
    const refuses = async (reason: string, change: () => Promise<() => Promise<unknown>>) => {
      await spoil();
      const undo = await change();
      const before = await others(tenantKey);
      await expect(resetDemoHousehold(db.em())).rejects.toThrow(reason);
      expect((await savings()).accountName).toBe('Changed');
      expect(await others(tenantKey)).toBe(before);
      await undo();
      await resetDemoHousehold(db.em());
    };

    const demoAppuser = { appuserKey };
    const demoTenant = await db.em().findOneOrFail(Tenant, { tenantKey }, { populate: ['ownerAppuserKey'] });
    const setTenant = (data: Partial<Tenant>) => db.em().nativeUpdate(Tenant, { tenantKey }, data);
    const endMembership = (member: { appuserKey: number }, of: number) => () => db.em().nativeUpdate(AppuserTenant, { appuserKey: member, tenantKey: { tenantKey: of } }, { deletedAt: new Date(), recordActive: false });

    // A person joined the demo household.
    await refuses('"otherMembers":1', async () => {
      const partner = await addPartner(db.em(), { ...regular, tenant: demoTenant });
      return endMembership(partner, tenantKey);
    });
    // Another demo account joined it that is not the seeded example.
    await refuses('"otherMembers":1', async () => {
      const partner = await addPartner(db.em(), { ...regular, tenant: demoTenant });
      await db.em().nativeUpdate(Appuser, { appuserKey: partner.appuserKey }, { accountType: demoTenant.ownerAppuserKey.accountType });
      return endMembership(partner, tenantKey);
    });
    // The demo user is also in the review household.
    await refuses('household of the demo appuser', async () => {
      const em = db.em();
      em.create(AppuserTenant, { appuserKey: getRef(em, Appuser, appuserKey), recordActive: true, role: HouseholdRole.MEMBER, tenantKey: getRef(em, Tenant, review.tenant.tenantKey) }, { partial: true });
      await em.flush();
      return endMembership(demoAppuser, review.tenant.tenantKey);
    });
    // The demo user holds an account in the review household, which matches a fixture by owner and id.
    await refuses('objects in another household', async () => {
      const em = db.em();
      const account = await addAccount(em, review, { name: 'Elsewhere', owner: getRef(em, Appuser, appuserKey) });
      return () => db.em().nativeDelete(Account, { accountKey: account.accountKey });
    });
    // The household is no longer the demo's: owned by somebody else, named otherwise, a regular one, or deleted.
    await refuses('owner does not match', async () => {
      await setTenant({ ownerAppuserKey: review.appuser });
      return () => setTenant({ ownerAppuserKey: demoTenant.ownerAppuserKey });
    });
    await refuses('demo tenant', async () => {
      await setTenant({ name: reviewPersona.householdName });
      return () => setTenant({ name: demoPersona.householdName });
    });
    await refuses('demo tenant', async () => {
      await setTenant({ tenantType: review.tenant.tenantType });
      return () => setTenant({ tenantType: demoTenant.tenantType });
    });
    await refuses('demo tenant', async () => {
      await setTenant({ deletedAt: new Date() });
      return () => db.em().nativeUpdate(Tenant, { tenantKey }, { deletedAt: null });
    });
  });
});
