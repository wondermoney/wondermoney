import { describe, expect, it, vi } from 'vitest';

import { seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { AppuserAccountType } from '@entity/Appuser';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import { FinancialEmailCandidateRepository } from '../financial-email-candidate.repository';

// The demo account is a shared showcase with a made-up address: no financial email goes to it.
describe('financial email candidates and the demo account', () => {
  const db = useTestDatabase();

  it.each(['budget', 'weekly', 'monthlyStory'] as const)('leaves the demo account out of the %s emails', async (stream) => {
    const em = db.em();
    const person = await seedHousehold(em);
    const demo = await seedHousehold(em);
    demo.appuser.accountType = AppuserAccountType.DEMO;
    await em.flush();

    const candidates = await new FinancialEmailCandidateRepository(db.em(), () => false).page(stream, 0, 500);

    expect(candidates).toContain(person.appuser.appuserKey);
    expect(candidates).not.toContain(demo.appuser.appuserKey);
  });
});
