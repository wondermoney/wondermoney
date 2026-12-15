import { describe, expect, it, vi } from 'vitest';

import { addAccount, addPartner, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { AppuserTenant } from '@entity/AppuserTenant';
import { NordigenRequisition, NordigenRequisitionStatus } from '@entity/NordigenRequisition';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import { FinancialEmailCandidateRepository } from '../financial-email-candidate.repository';

/*
 * Financial emails skip a person whose household holds an account stranded on a bank provider
 * that no longer syncs: its totals would be quietly wrong. That is the household they are in now,
 * not one they left.
 */
describe('financial email candidates and the households they belong to', () => {
  const db = useTestDatabase();

  it.each(['budget', 'weekly', 'monthlyStory'] as const)('judges the %s emails by the active household only', async (stream) => {
    const em = db.em();
    const stale = await seedHousehold(em);
    const requisition = em.create(NordigenRequisition, { appuserKey: stale.appuser, internalReference: `ref-${stream}`, requisitionId: `req-${stream}`, status: NordigenRequisitionStatus.LN, tenantKey: stale.tenant }, { partial: true });
    const stranded = await addAccount(em, stale, { name: 'Stranded' });
    stranded.nordigenRequisitionKey = requisition;
    const stayed = await addPartner(em, stale);
    const left = await addPartner(em, stale);
    const leftMembership = await em.findOneOrFail(AppuserTenant, { appuserKey: { appuserKey: left.appuserKey }, tenantKey: { tenantKey: stale.tenant.tenantKey } });
    leftMembership.recordActive = false;
    // The person who left is now in a household of their own, with nothing stranded.
    const own = await seedHousehold(em);
    em.create(AppuserTenant, { appuserKey: left, recordActive: true, tenantKey: own.tenant }, { partial: true });
    await em.flush();

    const candidates = await new FinancialEmailCandidateRepository(db.em()).page(stream, 0, 500);

    expect(candidates).toContain(left.appuserKey);
    expect(candidates).not.toContain(stayed.appuserKey);
    expect(candidates).not.toContain(stale.appuser.appuserKey);
  });
});
