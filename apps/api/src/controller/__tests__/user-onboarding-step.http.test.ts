import { describe, expect, it, vi } from 'vitest';

import { seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { Onboarding } from '@entity/Onboarding';
import userRoutes from '@route/user';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

describe('onboarding step completion', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const http = tenantHttp('/v1/user', userRoutes);

  it('accepts overlapping completions and records the step once', async () => {
    const em = db.em();
    const { appuser } = await seedHousehold(em);
    const step = new Onboarding();
    step.description = 'Account tour';
    step.step = 2;
    await em.persist(step).flush();

    const user = http.as(appuser);
    const onboardingPath = `/v1/user/${appuser.externalUserId}/onboarding`;
    const completePath = `${onboardingPath}/${step.step}/complete`;
    const responses = await Promise.all([user.post(completePath), user.post(completePath)]);

    expect(responses.map(({ status }) => status)).toEqual([200, 200]);
    const progress = await user.get(onboardingPath);
    expect(progress.status).toBe(200);
    expect(progress.body).toEqual({
      onboarding: [{ description: step.description, done: true, step: step.step }],
    });
  });
});
